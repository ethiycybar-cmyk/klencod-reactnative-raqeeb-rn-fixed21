package com.raqeeb.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Matrix;
import android.media.ExifInterface;
import android.net.Uri;
import android.util.Base64;

import androidx.core.content.FileProvider;

import com.facebook.react.bridge.BaseActivityEventListener;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;

/**
 * جسر أصلي بلا اعتماد على خدمات Google Play:
 *  - scanBarcode: كاميرا التطبيق (ScannerActivity) وقراءة الباركود بنموذج ML Kit المضمَّن.
 *  - takePhoto: التقاط صورة بكاميرا التطبيق وإرجاعها JPEG base64.
 *  - pickImage: اختيار صورة من المعرض وإرجاعها JPEG مصغّراً base64.
 *  - pickFile: اختيار أي ملف وإرجاعه base64 (استيراد النسخة الاحتياطية).
 */
public class RaqeebNativeModule extends ReactContextBaseJavaModule {
  private static final int SCAN_REQUEST = 4281;
  private static final int PHOTO_REQUEST = 4282;
  private static final int PICK_FILE_REQUEST = 4271;
  private static final int PICK_IMAGE_REQUEST = 4273;
  private static final int MAX_FILE_BYTES = 25 * 1024 * 1024;
  private static final int MAX_IMAGE_SIDE = 1600;

  private Promise scanPromise;
  private Promise photoPromise;
  private Promise pickFilePromise;
  private Promise imagePromise;

  private interface StreamSource {
    InputStream open() throws Exception;
  }

  private final BaseActivityEventListener activityListener = new BaseActivityEventListener() {
    @Override
    public void onActivityResult(Activity activity, int requestCode, int resultCode, Intent data) {
      if (requestCode == SCAN_REQUEST) {
        handleScan(resultCode, data);
      } else if (requestCode == PHOTO_REQUEST) {
        handlePhoto(resultCode, data);
      } else if (requestCode == PICK_FILE_REQUEST) {
        handlePickFile(resultCode, data);
      } else if (requestCode == PICK_IMAGE_REQUEST) {
        handlePickImage(resultCode, data);
      }
    }
  };

  public RaqeebNativeModule(ReactApplicationContext reactContext) {
    super(reactContext);
    reactContext.addActivityEventListener(activityListener);
  }

  @Override
  public String getName() {
    return "RaqeebNative";
  }

  // ------------------------------------------------------------ كاميرا التطبيق

  private boolean startScanner(Activity activity, String mode, int requestCode) {
    try {
      Intent intent = new Intent(activity, ScannerActivity.class);
      intent.putExtra(ScannerActivity.EXTRA_MODE, mode);
      activity.startActivityForResult(intent, requestCode);
      return true;
    } catch (Exception e) {
      return false;
    }
  }

  @ReactMethod
  public void scanBarcode(final Promise promise) {
    Activity activity = getReactApplicationContext().getCurrentActivity();
    if (activity == null) {
      promise.reject("NO_ACTIVITY", "no activity");
      return;
    }
    if (scanPromise != null) {
      promise.reject("BUSY", "scanner already open");
      return;
    }
    scanPromise = promise;
    if (!startScanner(activity, ScannerActivity.MODE_BARCODE, SCAN_REQUEST)) {
      scanPromise = null;
      promise.reject("CAMERA_FAILED", "cannot start scanner");
    }
  }

  private void handleScan(int resultCode, Intent data) {
    Promise promise = scanPromise;
    scanPromise = null;
    if (promise == null) {
      return;
    }
    if (resultCode == Activity.RESULT_OK && data != null) {
      String value = data.getStringExtra(ScannerActivity.RESULT_VALUE);
      if (value != null && !value.isEmpty()) {
        promise.resolve(value);
        return;
      }
    }
    rejectWithScannerError(promise, resultCode, data);
  }

  @ReactMethod
  public void takePhoto(final Promise promise) {
    Activity activity = getReactApplicationContext().getCurrentActivity();
    if (activity == null) {
      promise.reject("NO_ACTIVITY", "no activity");
      return;
    }
    if (photoPromise != null) {
      promise.reject("BUSY", "camera already open");
      return;
    }
    photoPromise = promise;
    if (!startScanner(activity, ScannerActivity.MODE_PHOTO, PHOTO_REQUEST)) {
      photoPromise = null;
      promise.reject("CAMERA_FAILED", "cannot start camera");
    }
  }

  private void handlePhoto(int resultCode, Intent data) {
    final Promise promise = photoPromise;
    photoPromise = null;
    if (promise == null) {
      return;
    }
    String path = (resultCode == Activity.RESULT_OK && data != null) ? data.getStringExtra(ScannerActivity.RESULT_PATH) : null;
    if (path == null) {
      rejectWithScannerError(promise, resultCode, data);
      return;
    }
    final File file = new File(path);
    new Thread(new Runnable() {
      @Override
      public void run() {
        try {
          InputStream in = new FileInputStream(file);
          ByteArrayOutputStream out = new ByteArrayOutputStream();
          byte[] buffer = new byte[16384];
          int read;
          while ((read = in.read(buffer)) != -1) {
            out.write(buffer, 0, read);
          }
          in.close();
          file.delete();
          promise.resolve(Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP));
        } catch (Exception e) {
          promise.reject("READ_FAILED", e.getMessage(), e);
        }
      }
    }).start();
  }

  private void rejectWithScannerError(Promise promise, int resultCode, Intent data) {
    String error = data != null ? data.getStringExtra(ScannerActivity.RESULT_ERROR) : null;
    String detail = data != null ? data.getStringExtra(ScannerActivity.RESULT_DETAIL) : null;
    if (resultCode == Activity.RESULT_FIRST_USER && error != null) {
      promise.reject(error, detail != null ? error + ": " + detail : error);
    } else {
      promise.reject("CANCELED", "canceled");
    }
  }


  // ------------------------------------------------------------- مشاركة ملف

  /**
   * يحفظ الملف في الكاش ويشاركه عبر FileProvider (ACTION_SEND).
   * إن مُرِّر رقم: يحاول فتح محادثته في واتساب مباشرة (com.whatsapp ثم w4b)، وإلا قائمة المشاركة.
   */
  @ReactMethod
  public void shareFile(String base64, String filename, String mime, String number, String message, Promise promise) {
    Activity activity = getReactApplicationContext().getCurrentActivity();
    if (activity == null) {
      promise.reject("NO_ACTIVITY", "no activity");
      return;
    }
    try {
      byte[] bytes = Base64.decode(base64, Base64.DEFAULT);
      if (bytes == null || bytes.length < 100) {
        promise.reject("EMPTY_FILE", "file is empty (" + (bytes == null ? 0 : bytes.length) + " bytes)");
        return;
      }
      Context context = getReactApplicationContext();
      File dir = new File(context.getCacheDir(), "shared");
      if (!dir.exists()) {
        dir.mkdirs();
      }
      long cutoff = System.currentTimeMillis() - 24L * 60L * 60L * 1000L;
      File[] old = dir.listFiles();
      if (old != null) {
        for (File f : old) {
          if (f.lastModified() < cutoff) {
            f.delete();
          }
        }
      }
      File file = new File(dir, filename);
      FileOutputStream out = new FileOutputStream(file);
      out.write(bytes);
      out.close();

      Uri uri = FileProvider.getUriForFile(context, context.getPackageName() + ".raqeeb.fileprovider", file);
      Intent send = new Intent(Intent.ACTION_SEND);
      send.setType(mime);
      send.putExtra(Intent.EXTRA_STREAM, uri);
      if (message != null && !message.isEmpty()) {
        send.putExtra(Intent.EXTRA_TEXT, message);
      }
      send.setClipData(ClipData.newRawUri("report", uri));
      send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

      boolean launched = false;
      if (number != null && !number.isEmpty()) {
        String[] packages = new String[] {"com.whatsapp", "com.whatsapp.w4b"};
        for (String pkg : packages) {
          Intent direct = new Intent(send);
          direct.setPackage(pkg);
          direct.putExtra("jid", number + "@s.whatsapp.net");
          try {
            activity.startActivity(direct);
            launched = true;
            break;
          } catch (ActivityNotFoundException ignored) {
            // التطبيق غير مثبّت؛ نجرّب التالي ثم القائمة العامة.
          }
        }
      }
      if (!launched) {
        activity.startActivity(Intent.createChooser(send, "مشاركة"));
      }
      promise.resolve(bytes.length);
    } catch (ActivityNotFoundException e) {
      promise.reject("NO_APP", "no app can receive the file", e);
    } catch (Exception e) {
      promise.reject("SHARE_FAILED", e.getMessage(), e);
    }
  }

  // ------------------------------------------------------------------ الملفات

  @ReactMethod
  public void pickFile(final Promise promise) {
    Activity activity = getReactApplicationContext().getCurrentActivity();
    if (activity == null) {
      promise.reject("NO_ACTIVITY", "no activity");
      return;
    }
    if (pickFilePromise != null) {
      promise.reject("BUSY", "picker already open");
      return;
    }
    pickFilePromise = promise;
    try {
      Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
      intent.addCategory(Intent.CATEGORY_OPENABLE);
      intent.setType("*/*");
      activity.startActivityForResult(intent, PICK_FILE_REQUEST);
    } catch (Exception e) {
      pickFilePromise = null;
      promise.reject("PICK_FAILED", e.getMessage(), e);
    }
  }

  private void handlePickFile(int resultCode, Intent data) {
    final Promise promise = pickFilePromise;
    pickFilePromise = null;
    if (promise == null) {
      return;
    }
    if (resultCode != Activity.RESULT_OK || data == null || data.getData() == null) {
      promise.reject("CANCELED", "canceled");
      return;
    }
    final Uri uri = data.getData();
    final ContentResolver resolver = getReactApplicationContext().getContentResolver();
    new Thread(new Runnable() {
      @Override
      public void run() {
        try {
          InputStream in = resolver.openInputStream(uri);
          if (in == null) {
            promise.reject("READ_FAILED", "cannot open file");
            return;
          }
          ByteArrayOutputStream out = new ByteArrayOutputStream();
          byte[] buffer = new byte[16384];
          int read;
          int total = 0;
          while ((read = in.read(buffer)) != -1) {
            total += read;
            if (total > MAX_FILE_BYTES) {
              in.close();
              promise.reject("TOO_LARGE", "file too large");
              return;
            }
            out.write(buffer, 0, read);
          }
          in.close();
          promise.resolve(Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP));
        } catch (Exception e) {
          promise.reject("READ_FAILED", e.getMessage(), e);
        }
      }
    }).start();
  }

  // -------------------------------------------------------------- صورة المعرض

  @ReactMethod
  public void pickImage(final Promise promise) {
    Activity activity = getReactApplicationContext().getCurrentActivity();
    if (activity == null) {
      promise.reject("NO_ACTIVITY", "no activity");
      return;
    }
    if (imagePromise != null) {
      promise.reject("BUSY", "picker already open");
      return;
    }
    imagePromise = promise;
    try {
      Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
      intent.addCategory(Intent.CATEGORY_OPENABLE);
      intent.setType("image/*");
      activity.startActivityForResult(intent, PICK_IMAGE_REQUEST);
    } catch (Exception e) {
      imagePromise = null;
      promise.reject("PICK_FAILED", e.getMessage(), e);
    }
  }

  private void handlePickImage(int resultCode, Intent data) {
    final Promise promise = imagePromise;
    imagePromise = null;
    if (promise == null) {
      return;
    }
    if (resultCode != Activity.RESULT_OK || data == null || data.getData() == null) {
      promise.reject("CANCELED", "canceled");
      return;
    }
    final Uri uri = data.getData();
    final ContentResolver resolver = getReactApplicationContext().getContentResolver();
    new Thread(new Runnable() {
      @Override
      public void run() {
        try {
          String base64 = encodeImage(new StreamSource() {
            @Override
            public InputStream open() throws Exception {
              return resolver.openInputStream(uri);
            }
          });
          promise.resolve(base64);
        } catch (Exception e) {
          promise.reject("READ_FAILED", e.getMessage(), e);
        }
      }
    }).start();
  }

  /** يفك الصورة بحجم مناسب، يصحح الاتجاه من EXIF، يصغّرها لأقصى 1600 بكسل، ويضغطها JPEG. */
  private String encodeImage(StreamSource source) throws Exception {
    BitmapFactory.Options bounds = new BitmapFactory.Options();
    bounds.inJustDecodeBounds = true;
    InputStream in = source.open();
    if (in == null) {
      throw new Exception("cannot open image");
    }
    try {
      BitmapFactory.decodeStream(in, null, bounds);
    } finally {
      in.close();
    }
    int width = bounds.outWidth;
    int height = bounds.outHeight;
    if (width <= 0 || height <= 0) {
      throw new Exception("not an image");
    }
    int sample = 1;
    while ((width / sample) > MAX_IMAGE_SIDE * 2 || (height / sample) > MAX_IMAGE_SIDE * 2) {
      sample *= 2;
    }
    BitmapFactory.Options options = new BitmapFactory.Options();
    options.inSampleSize = sample;
    Bitmap bitmap;
    in = source.open();
    try {
      bitmap = BitmapFactory.decodeStream(in, null, options);
    } finally {
      in.close();
    }
    if (bitmap == null) {
      throw new Exception("decode failed");
    }

    int rotation = 0;
    try {
      InputStream exifStream = source.open();
      try {
        ExifInterface exif = new ExifInterface(exifStream);
        int orientation = exif.getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL);
        if (orientation == ExifInterface.ORIENTATION_ROTATE_90) {
          rotation = 90;
        } else if (orientation == ExifInterface.ORIENTATION_ROTATE_180) {
          rotation = 180;
        } else if (orientation == ExifInterface.ORIENTATION_ROTATE_270) {
          rotation = 270;
        }
      } finally {
        exifStream.close();
      }
    } catch (Exception ignored) {
      // بدون EXIF نكمل بدون تدوير.
    }

    float scale = Math.min(1f, (float) MAX_IMAGE_SIDE / (float) Math.max(bitmap.getWidth(), bitmap.getHeight()));
    Matrix matrix = new Matrix();
    if (scale < 1f) {
      matrix.postScale(scale, scale);
    }
    if (rotation != 0) {
      matrix.postRotate(rotation);
    }
    Bitmap result = bitmap;
    if (!matrix.isIdentity()) {
      result = Bitmap.createBitmap(bitmap, 0, 0, bitmap.getWidth(), bitmap.getHeight(), matrix, true);
    }
    ByteArrayOutputStream bytes = new ByteArrayOutputStream();
    result.compress(Bitmap.CompressFormat.JPEG, 82, bytes);
    if (result != bitmap) {
      bitmap.recycle();
    }
    result.recycle();
    return Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP);
  }
}
