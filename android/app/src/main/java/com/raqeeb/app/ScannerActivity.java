package com.raqeeb.app;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.TextView;

import androidx.appcompat.app.AppCompatActivity;
import androidx.camera.core.CameraSelector;
import androidx.camera.core.Preview;
import androidx.camera.lifecycle.ProcessCameraProvider;
import androidx.camera.view.PreviewView;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.google.common.util.concurrent.ListenableFuture;
import com.google.zxing.BarcodeFormat;
import com.google.zxing.BinaryBitmap;
import com.google.zxing.DecodeHintType;
import com.google.zxing.MultiFormatReader;
import com.google.zxing.RGBLuminanceSource;
import com.google.zxing.Result;
import com.google.zxing.common.HybridBinarizer;

import java.io.File;
import java.io.FileOutputStream;
import java.util.Arrays;
import java.util.EnumMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * شاشة كاميرا مستقلة (CameraX) لا تعتمد على خدمات Google Play:
 *  - وضع barcode: قراءة الباركود حيّاً بمكتبة ZXing (Java خالصة، تعمل على أي هاتف).
 *  - وضع photo: التقاط صورة (لتحليل رف المنتجات لاحقاً) وحفظها في ملف مؤقت.
 */
public class ScannerActivity extends AppCompatActivity {
  public static final String EXTRA_MODE = "mode";
  public static final String MODE_BARCODE = "barcode";
  public static final String MODE_PHOTO = "photo";
  public static final String RESULT_VALUE = "value";
  public static final String RESULT_PATH = "path";
  public static final String RESULT_ERROR = "error";
  public static final String RESULT_DETAIL = "detail";

  private static final int CAMERA_PERMISSION_REQUEST = 7311;
  private static final int SCAN_INTERVAL_MS = 300;
  private static final int MAX_PHOTO_EDGE = 2048;

  private PreviewView previewView;
  private final MultiFormatReader reader = new MultiFormatReader();
  private final ExecutorService executor = Executors.newSingleThreadExecutor();
  private boolean photoMode;
  private boolean scanning = false;
  private boolean processing = false;
  private boolean finished = false;
  private final Handler handler = new Handler(Looper.getMainLooper());

  @Override
  protected void onCreate(Bundle savedInstanceState) {
    super.onCreate(savedInstanceState);
    photoMode = MODE_PHOTO.equals(getIntent().getStringExtra(EXTRA_MODE));
    buildUi();
    if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
      startCamera();
    } else {
      ActivityCompat.requestPermissions(this, new String[] {Manifest.permission.CAMERA}, CAMERA_PERMISSION_REQUEST);
    }
  }

  private int dp(int value) {
    return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value, getResources().getDisplayMetrics());
  }

  private void buildUi() {
    FrameLayout root = new FrameLayout(this);
    root.setBackgroundColor(Color.BLACK);

    previewView = new PreviewView(this);
    previewView.setImplementationMode(PreviewView.ImplementationMode.COMPATIBLE);
    root.addView(previewView, new FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

    TextView hint = new TextView(this);
    hint.setText(photoMode ? "وجّه الكاميرا نحو الرف ثم اضغط التقاط" : "وجّه الكاميرا نحو الباركود");
    hint.setTextColor(Color.WHITE);
    hint.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
    hint.setGravity(Gravity.CENTER);
    hint.setBackgroundColor(0x99000000);
    hint.setPadding(dp(16), dp(14), dp(16), dp(14));
    FrameLayout.LayoutParams hintParams = new FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP);
    hintParams.topMargin = dp(40);
    root.addView(hint, hintParams);

    Button close = new Button(this);
    close.setText("إغلاق");
    close.setOnClickListener(v -> {
      if (!finished) {
        finished = true;
        setResult(Activity.RESULT_CANCELED);
        finish();
      }
    });
    FrameLayout.LayoutParams closeParams = new FrameLayout.LayoutParams(
        ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM | Gravity.START);
    closeParams.leftMargin = dp(20);
    closeParams.bottomMargin = dp(48);
    root.addView(close, closeParams);

    if (photoMode) {
      Button shoot = new Button(this);
      shoot.setText("التقاط");
      shoot.setOnClickListener(v -> capturePhoto());
      FrameLayout.LayoutParams shootParams = new FrameLayout.LayoutParams(
          ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
      shootParams.bottomMargin = dp(48);
      root.addView(shoot, shootParams);
    }

    setContentView(root);
  }

  private void startCamera() {
    final ListenableFuture<ProcessCameraProvider> future = ProcessCameraProvider.getInstance(this);
    future.addListener(new Runnable() {
      @Override
      public void run() {
        try {
          ProcessCameraProvider provider = future.get();
          Preview preview = new Preview.Builder().build();
          preview.setSurfaceProvider(previewView.getSurfaceProvider());
          provider.unbindAll();
          provider.bindToLifecycle(ScannerActivity.this, CameraSelector.DEFAULT_BACK_CAMERA, preview);
          if (!photoMode) {
            startScanning();
          }
        } catch (Exception e) {
          finishWithError("CAMERA_FAILED", describe(e));
        }
      }
    }, ContextCompat.getMainExecutor(this));
  }

  private String describe(Throwable t) {
    String message = t.getMessage();
    String name = t.getClass().getSimpleName();
    return message == null || message.isEmpty() ? name : name + ": " + message;
  }

  private void startScanning() {
    Map<DecodeHintType, Object> hints = new EnumMap<DecodeHintType, Object>(DecodeHintType.class);
    hints.put(DecodeHintType.TRY_HARDER, Boolean.TRUE);
    hints.put(DecodeHintType.POSSIBLE_FORMATS, Arrays.asList(
        BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A, BarcodeFormat.UPC_E,
        BarcodeFormat.CODE_128, BarcodeFormat.CODE_39, BarcodeFormat.CODE_93, BarcodeFormat.ITF,
        BarcodeFormat.CODABAR, BarcodeFormat.QR_CODE, BarcodeFormat.DATA_MATRIX));
    reader.setHints(hints);
    scanning = true;
    scheduleNextScan();
  }

  private void scheduleNextScan() {
    handler.postDelayed(scanTick, SCAN_INTERVAL_MS);
  }

  private final Runnable scanTick = new Runnable() {
    @Override
    public void run() {
      if (!scanning || finished) {
        return;
      }
      if (processing) {
        scheduleNextScan();
        return;
      }
      final Bitmap bitmap = previewView.getBitmap();
      if (bitmap == null) {
        scheduleNextScan();
        return;
      }
      processing = true;
      executor.execute(new Runnable() {
        @Override
        public void run() {
          final String value = decode(bitmap);
          runOnUiThread(new Runnable() {
            @Override
            public void run() {
              processing = false;
              if (value != null && !value.isEmpty()) {
                finishWithValue(value);
              } else if (!finished && scanning) {
                scheduleNextScan();
              }
            }
          });
        }
      });
    }
  };

  /** يفك أول باركود في الصورة، أو يعيد null. يعمل في خيط خلفي. */
  private String decode(Bitmap source) {
    try {
      int width = source.getWidth();
      int height = source.getHeight();
      float scale = Math.min(1f, 1280f / (float) Math.max(width, height));
      Bitmap work = source;
      if (scale < 1f) {
        work = Bitmap.createScaledBitmap(source, Math.round(width * scale), Math.round(height * scale), true);
      }
      int w = work.getWidth();
      int h = work.getHeight();
      int[] pixels = new int[w * h];
      work.getPixels(pixels, 0, w, 0, 0, w, h);
      RGBLuminanceSource luminance = new RGBLuminanceSource(w, h, pixels);
      Result result = reader.decodeWithState(new BinaryBitmap(new HybridBinarizer(luminance)));
      return result.getText();
    } catch (Exception e) {
      return null; // لا يوجد باركود واضح في هذه اللقطة
    } finally {
      reader.reset();
    }
  }

  private void capturePhoto() {
    if (finished) {
      return;
    }
    Bitmap bitmap = previewView.getBitmap();
    if (bitmap == null) {
      finishWithError("CAPTURE_FAILED");
      return;
    }
    try {
      float scale = Math.min(1f, (float) MAX_PHOTO_EDGE / Math.max(bitmap.getWidth(), bitmap.getHeight()));
      Bitmap output = bitmap;
      if (scale < 1f) {
        output = Bitmap.createScaledBitmap(bitmap, Math.round(bitmap.getWidth() * scale), Math.round(bitmap.getHeight() * scale), true);
      }
      File file = new File(getCacheDir(), "shelf-" + System.currentTimeMillis() + ".jpg");
      FileOutputStream stream = new FileOutputStream(file);
      output.compress(Bitmap.CompressFormat.JPEG, 90, stream);
      stream.close();
      finishWithPath(file.getAbsolutePath());
    } catch (Exception e) {
      finishWithError("CAPTURE_FAILED");
    }
  }

  @Override
  public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
    super.onRequestPermissionsResult(requestCode, permissions, grantResults);
    if (requestCode == CAMERA_PERMISSION_REQUEST) {
      if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
        startCamera();
      } else {
        finishWithError("PERMISSION_DENIED");
      }
    }
  }

  private void finishWithValue(String value) {
    if (finished) {
      return;
    }
    finished = true;
    Intent data = new Intent();
    data.putExtra(RESULT_VALUE, value);
    setResult(Activity.RESULT_OK, data);
    finish();
  }

  private void finishWithPath(String path) {
    if (finished) {
      return;
    }
    finished = true;
    Intent data = new Intent();
    data.putExtra(RESULT_PATH, path);
    setResult(Activity.RESULT_OK, data);
    finish();
  }

  private void finishWithError(String code) {
    finishWithError(code, null);
  }

  private void finishWithError(String code, String detail) {
    if (finished) {
      return;
    }
    finished = true;
    Intent data = new Intent();
    data.putExtra(RESULT_ERROR, code);
    if (detail != null) {
      data.putExtra(RESULT_DETAIL, detail);
    }
    setResult(Activity.RESULT_FIRST_USER, data);
    finish();
  }

  @Override
  protected void onDestroy() {
    scanning = false;
    handler.removeCallbacksAndMessages(null);
    executor.shutdownNow();
    super.onDestroy();
  }
}
