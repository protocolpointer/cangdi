package app.deepseekdemo.wrapper;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.ContentValues;
import android.content.Context;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.View;
import android.view.Window;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.JsPromptResult;
import android.webkit.JsResult;
import android.webkit.PermissionRequest;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.ProgressBar;
import android.widget.Toast;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Thin WebView shell around the official DeepSeek chat demo:
 * https://cdn.deepseek.com/chat-demo
 */
public class MainActivity extends Activity {

    private static final String START_URL = "https://cdn.deepseek.com/chat-demo";
    private static final String ALLOWED_HOST = "deepseek.com";
    private static final String UA_SUFFIX = " DeepSeekDemo/1.0";

    private static final int REQ_FILE_CHOOSER = 1001;
    private static final int REQ_WEB_PERMISSIONS = 1002;

    private static final String BRIDGE_NAME = "DeepSeekDemoBridge";

    private WebView webView;
    private ProgressBar progress;
    private View errorPanel;

    private ValueCallback<Uri[]> filePathCallback;
    private PermissionRequest pendingPermissionRequest;
    private String lastErrorUrl;

    private final Map<String, BlobSink> blobSinks = new HashMap<String, BlobSink>();
    private int blobSeq = 0;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        webView = findViewById(R.id.webview);
        progress = findViewById(R.id.progress);
        errorPanel = findViewById(R.id.error_panel);

        findViewById(R.id.retry).setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                errorPanel.setVisibility(View.GONE);
                progress.setVisibility(View.VISIBLE);
                webView.loadUrl(lastErrorUrl != null ? lastErrorUrl : START_URL);
            }
        });

        applySystemBarColors();
        configureWebView();

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState);
        } else {
            webView.loadUrl(START_URL);
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void configureWebView() {
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setSupportMultipleWindows(false);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setAllowFileAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            settings.setAlgorithmicDarkeningAllowed(false);
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            settings.setForceDark(WebSettings.FORCE_DARK_OFF);
        }

        String ua = settings.getUserAgentString();
        if (ua != null && !ua.contains(UA_SUFFIX.trim())) {
            settings.setUserAgentString(ua + UA_SUFFIX);
        }

        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        webView.setWebViewClient(new AppWebViewClient());
        webView.setWebChromeClient(new AppChromeClient());
        webView.setDownloadListener(new AppDownloadListener());
        webView.addJavascriptInterface(new BlobBridge(), BRIDGE_NAME);
    }

    private void applySystemBarColors() {
        boolean dark = (getResources().getConfiguration().uiMode
                & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        int barColor = dark ? Color.parseColor("#0E1116") : Color.WHITE;

        Window window = getWindow();
        window.setStatusBarColor(barColor);
        window.setNavigationBarColor(barColor);

        View decor = window.getDecorView();
        int flags = decor.getSystemUiVisibility();
        if (dark) {
            flags &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            flags &= ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        } else {
            flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        }
        decor.setSystemUiVisibility(flags);
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        applySystemBarColors();
    }

    @Override
    public void onBackPressed() {
        if (errorPanel.getVisibility() == View.VISIBLE) {
            super.onBackPressed();
            return;
        }
        if (webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (webView != null) {
            webView.saveState(outState);
        }
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.stopLoading();
            webView.loadUrl("about:blank");
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_FILE_CHOOSER) {
            Uri[] results = null;
            if (resultCode == RESULT_OK) {
                results = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
            }
            if (filePathCallback != null) {
                filePathCallback.onReceiveValue(results);
                filePathCallback = null;
            }
            return;
        }
        super.onActivityResult(requestCode, resultCode, data);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        if (requestCode == REQ_WEB_PERMISSIONS) {
            PermissionRequest request = pendingPermissionRequest;
            pendingPermissionRequest = null;
            if (request == null) {
                return;
            }
            boolean granted = grantResults.length > 0;
            for (int result : grantResults) {
                if (result != PackageManager.PERMISSION_GRANTED) {
                    granted = false;
                    break;
                }
            }
            if (granted) {
                request.grant(request.getResources());
            } else {
                request.deny();
            }
            return;
        }
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
    }

    private boolean hasPermission(String permission) {
        return checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
    }

    private void openExternal(Uri uri) {
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, uri);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
        } catch (ActivityNotFoundException e) {
            Toast.makeText(this, "无法打开该链接", Toast.LENGTH_SHORT).show();
        }
    }

    private class AppWebViewClient extends WebViewClient {

        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            String scheme = uri.getScheme();
            // In-document resources the WebView can render itself (attachment previews).
            if ("blob".equals(scheme) || "data".equals(scheme) || "about".equals(scheme)) {
                return false;
            }
            if (scheme != null && !"http".equals(scheme) && !"https".equals(scheme)) {
                openExternal(uri);
                return true;
            }
            String host = uri.getHost();
            if (host != null
                    && (host.equals(ALLOWED_HOST) || host.endsWith("." + ALLOWED_HOST))) {
                return false;
            }
            openExternal(uri);
            return true;
        }

        @Override
        public void onPageStarted(WebView view, String url, Bitmap favicon) {
            progress.setVisibility(View.VISIBLE);
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            progress.setVisibility(View.GONE);
            injectBridgeScript();
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame()) {
                lastErrorUrl = request.getUrl() != null ? request.getUrl().toString() : null;
                progress.setVisibility(View.GONE);
                errorPanel.setVisibility(View.VISIBLE);
            }
        }
    }

    private class AppChromeClient extends WebChromeClient {

        @Override
        public void onProgressChanged(WebView view, int newProgress) {
            progress.setProgress(newProgress);
            if (newProgress >= 100) {
                progress.setVisibility(View.GONE);
            }
        }

        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                         FileChooserParams params) {
            if (filePathCallback != null) {
                filePathCallback.onReceiveValue(null);
            }
            filePathCallback = callback;
            Intent intent = params.createIntent();
            intent.addCategory(Intent.CATEGORY_OPENABLE);
            try {
                startActivityForResult(intent, REQ_FILE_CHOOSER);
                return true;
            } catch (ActivityNotFoundException e) {
                filePathCallback = null;
                Toast.makeText(MainActivity.this, "未找到可用的文件选择器", Toast.LENGTH_SHORT).show();
                return false;
            }
        }

        @Override
        public void onPermissionRequest(final PermissionRequest request) {
            List<String> needed = new ArrayList<>();
            for (String resource : request.getResources()) {
                if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)
                        && !hasPermission(android.Manifest.permission.RECORD_AUDIO)) {
                    needed.add(android.Manifest.permission.RECORD_AUDIO);
                } else if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)
                        && !hasPermission(android.Manifest.permission.CAMERA)) {
                    needed.add(android.Manifest.permission.CAMERA);
                }
            }
            if (needed.isEmpty()) {
                request.grant(request.getResources());
            } else {
                pendingPermissionRequest = request;
                requestPermissions(needed.toArray(new String[0]), REQ_WEB_PERMISSIONS);
            }
        }

        @Override
        public boolean onJsAlert(WebView view, String url, String message, final JsResult result) {
            new AlertDialog.Builder(MainActivity.this)
                    .setMessage(message)
                    .setPositiveButton(android.R.string.ok, new DialogInterface.OnClickListener() {
                        @Override
                        public void onClick(DialogInterface dialog, int which) {
                            result.confirm();
                        }
                    })
                    .setOnCancelListener(new DialogInterface.OnCancelListener() {
                        @Override
                        public void onCancel(DialogInterface dialog) {
                            result.cancel();
                        }
                    })
                    .show();
            return true;
        }

        @Override
        public boolean onJsConfirm(WebView view, String url, String message, final JsResult result) {
            new AlertDialog.Builder(MainActivity.this)
                    .setMessage(message)
                    .setPositiveButton(android.R.string.ok, new DialogInterface.OnClickListener() {
                        @Override
                        public void onClick(DialogInterface dialog, int which) {
                            result.confirm();
                        }
                    })
                    .setNegativeButton(android.R.string.cancel, new DialogInterface.OnClickListener() {
                        @Override
                        public void onClick(DialogInterface dialog, int which) {
                            result.cancel();
                        }
                    })
                    .setOnCancelListener(new DialogInterface.OnCancelListener() {
                        @Override
                        public void onCancel(DialogInterface dialog) {
                            result.cancel();
                        }
                    })
                    .show();
            return true;
        }

        @Override
        public boolean onJsPrompt(WebView view, String url, String message, String defaultValue,
                                  final JsPromptResult result) {
            final EditText input = new EditText(MainActivity.this);
            input.setText(defaultValue);
            new AlertDialog.Builder(MainActivity.this)
                    .setMessage(message)
                    .setView(input)
                    .setPositiveButton(android.R.string.ok, new DialogInterface.OnClickListener() {
                        @Override
                        public void onClick(DialogInterface dialog, int which) {
                            result.confirm(input.getText().toString());
                        }
                    })
                    .setNegativeButton(android.R.string.cancel, new DialogInterface.OnClickListener() {
                        @Override
                        public void onClick(DialogInterface dialog, int which) {
                            result.cancel();
                        }
                    })
                    .setOnCancelListener(new DialogInterface.OnCancelListener() {
                        @Override
                        public void onCancel(DialogInterface dialog) {
                            result.cancel();
                        }
                    })
                    .show();
            return true;
        }
    }

    private class AppDownloadListener implements DownloadListener {

        @Override
        public void onDownloadStart(String url, String userAgent, String contentDisposition,
                                    String mimetype, long contentLength) {
            try {
                DownloadManager.Request request = new DownloadManager.Request(Uri.parse(url));
                request.addRequestHeader("User-Agent", userAgent);
                if (mimetype != null && !mimetype.isEmpty()) {
                    request.setMimeType(mimetype);
                }
                request.setNotificationVisibility(
                        DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);

                String fileName = URLUtil.guessFileName(url, contentDisposition, mimetype);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    request.setDestinationInExternalPublicDir(
                            Environment.DIRECTORY_DOWNLOADS, fileName);
                } else {
                    request.setDestinationInExternalFilesDir(MainActivity.this,
                            Environment.DIRECTORY_DOWNLOADS, fileName);
                }

                DownloadManager manager =
                        (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
                if (manager == null) {
                    openExternal(Uri.parse(url));
                    return;
                }
                manager.enqueue(request);
                Toast.makeText(MainActivity.this, R.string.download_started, Toast.LENGTH_SHORT)
                        .show();
            } catch (Exception e) {
                openExternal(Uri.parse(url));
            }
        }
    }

    // ---- blob download bridge -------------------------------------------------

    private void injectBridgeScript() {
        try {
            InputStream in = getResources().openRawResource(R.raw.inject);
            ByteArrayOutputStream buffer = new ByteArrayOutputStream();
            byte[] chunk = new byte[4096];
            int read;
            while ((read = in.read(chunk)) > 0) {
                buffer.write(chunk, 0, read);
            }
            in.close();
            if (webView != null) {
                webView.evaluateJavascript(buffer.toString("UTF-8"), null);
            }
        } catch (Exception ignored) {
        }
    }

    private boolean isTrustedPage() {
        String url = webView != null ? webView.getUrl() : null;
        if (url == null) {
            return false;
        }
        String host = Uri.parse(url).getHost();
        return host != null && (host.equals(ALLOWED_HOST) || host.endsWith("." + ALLOWED_HOST));
    }

    /**
     * Receives blobs the page tries to download through a detached anchor element,
     * which Android WebView cannot route to DownloadManager on its own.
     */
    private class BlobBridge {

        @JavascriptInterface
        public String begin(String name, String mime) {
            if (!isTrustedPage()) {
                return "";
            }
            try {
                BlobSink sink = new BlobSink(MainActivity.this, name, mime);
                String id = "blob-" + (++blobSeq);
                synchronized (blobSinks) {
                    blobSinks.put(id, sink);
                }
                return id;
            } catch (Exception e) {
                return "";
            }
        }

        @JavascriptInterface
        public void chunk(String id, String base64) {
            BlobSink sink;
            synchronized (blobSinks) {
                sink = blobSinks.get(id);
            }
            if (sink == null) {
                return;
            }
            try {
                sink.write(Base64.decode(base64, Base64.DEFAULT));
            } catch (Exception e) {
                sink.fail();
            }
        }

        @JavascriptInterface
        public String finish(String id) {
            BlobSink sink;
            synchronized (blobSinks) {
                sink = blobSinks.remove(id);
            }
            if (sink == null) {
                return "";
            }
            final String result;
            try {
                result = sink.finish();
            } catch (Exception e) {
                sink.abort();
                toastOnUi("保存失败");
                return "";
            }
            toastOnUi("已保存：" + result);
            return result;
        }

        @JavascriptInterface
        public void abort(String id) {
            BlobSink sink;
            synchronized (blobSinks) {
                sink = blobSinks.remove(id);
            }
            if (sink != null) {
                sink.abort();
            }
        }
    }

    private void toastOnUi(final String message) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                Toast.makeText(MainActivity.this, message, Toast.LENGTH_LONG).show();
            }
        });
    }

    /** Streams one blob to the Downloads collection (API 29+) or app storage (API 26-28). */
    private static class BlobSink {

        private final Context context;
        private final String displayName;
        private final String mime;
        private OutputStream out;
        private Uri uri;
        private File file;
        private boolean broken;

        BlobSink(Context activityContext, String rawName, String rawMime) throws IOException {
            this.context = activityContext.getApplicationContext();
            this.displayName = sanitize(rawName);
            this.mime = rawMime == null || rawMime.isEmpty()
                    ? "application/octet-stream" : rawMime;
            open();
        }

        private static String sanitize(String name) {
            String cleaned = name == null
                    ? "" : name.replaceAll("[\\\\/:*?\"<>|\\r\\n]", "_").trim();
            return cleaned.isEmpty() ? "download.bin" : cleaned;
        }

        private void open() throws IOException {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.DISPLAY_NAME, displayName);
                values.put(MediaStore.Downloads.MIME_TYPE, mime);
                values.put(MediaStore.Downloads.IS_PENDING, 1);
                uri = context.getContentResolver()
                        .insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (uri == null) {
                    throw new IOException("MediaStore insert failed");
                }
                out = context.getContentResolver().openOutputStream(uri);
                if (out == null) {
                    throw new IOException("MediaStore open failed");
                }
            } else {
                File dir = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                if (dir == null) {
                    throw new IOException("no external files dir");
                }
                if (!dir.exists() && !dir.mkdirs()) {
                    throw new IOException("mkdirs failed");
                }
                file = new File(dir, displayName);
                out = new FileOutputStream(file);
            }
        }

        void write(byte[] data) {
            if (broken || out == null) {
                return;
            }
            try {
                out.write(data);
            } catch (IOException e) {
                broken = true;
            }
        }

        void fail() {
            broken = true;
        }

        String finish() throws IOException {
            out.flush();
            out.close();
            if (uri != null) {
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.IS_PENDING, 0);
                context.getContentResolver().update(uri, values, null, null);
                return "下载/" + displayName;
            }
            return file != null ? file.getAbsolutePath() : "";
        }

        void abort() {
            try {
                if (out != null) {
                    out.close();
                }
            } catch (IOException ignored) {
            }
            if (uri != null) {
                try {
                    context.getContentResolver().delete(uri, null, null);
                } catch (Exception ignored) {
                }
            }
            if (file != null) {
                file.delete();
            }
        }
    }
}
