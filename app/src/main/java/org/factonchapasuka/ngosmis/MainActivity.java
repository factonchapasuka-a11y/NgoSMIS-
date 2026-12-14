package org.factonchapasuka.ngosmis;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.res.AssetManager;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowInsets;
import android.webkit.WebChromeClient;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.lang.ref.WeakReference;
import java.nio.charset.StandardCharsets;
import java.util.Collections;

public final class MainActivity extends Activity {
    private static final int CREATE_CSV_REQUEST = 1;
    private static final String APP_ASSET_HOST = "appassets.androidplatform.net";
    private WebView webView;
    private String pendingCsv;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(Color.rgb(18, 59, 93));
        getWindow().setNavigationBarColor(Color.rgb(18, 59, 93));

        webView = new WebView(this);
        webView.setBackgroundColor(Color.rgb(18, 59, 93));
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        webView.addJavascriptInterface(new AndroidBridge(this), "NgoSMISAndroid");
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(
                    WebView view,
                    WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (!"https".equals(uri.getScheme()) || !APP_ASSET_HOST.equals(uri.getHost())) {
                    return super.shouldInterceptRequest(view, request);
                }
                String path = uri.getPath();
                if (!"GET".equals(request.getMethod())
                        || (!"/assets/index.html".equals(path)
                        && !"/assets/supabase-config.js".equals(path)
                        && !"/assets/offline.html".equals(path))) {
                    return errorResponse(404, "Not Found");
                }
                String assetPath = path.substring(1);
                try {
                    InputStream asset = getAssets().open(assetPath, AssetManager.ACCESS_STREAMING);
                    return new WebResourceResponse(mimeType(assetPath), "UTF-8", asset);
                } catch (IOException error) {
                    return errorResponse(404, "Not Found");
                }
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                return !"https".equals(uri.getScheme())
                        || !APP_ASSET_HOST.equals(uri.getHost())
                        || uri.getPath() == null
                        || !uri.getPath().startsWith("/assets/");
            }
        });
        webView.setWebChromeClient(new WebChromeClient());
        if (Build.VERSION.SDK_INT >= 35) {
            getWindow().setDecorFitsSystemWindows(false);
            webView.setOnApplyWindowInsetsListener((view, windowInsets) -> {
                Insets insets = windowInsets.getInsets(
                        WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                view.setPadding(insets.left, insets.top, insets.right, insets.bottom);
                return windowInsets;
            });
        }
        setContentView(webView);
        webView.requestApplyInsets();
        String appPage = BuildConfig.FLAVOR.equals("offline") ? "offline.html" : "index.html";
        webView.loadUrl("https://" + APP_ASSET_HOST + "/assets/" + appPage);
    }

    private static String mimeType(String path) {
        if (path.endsWith(".html")) {
            return "text/html";
        }
        if (path.endsWith(".js")) {
            return "text/javascript";
        }
        if (path.endsWith(".css")) {
            return "text/css";
        }
        return "application/octet-stream";
    }

    private static WebResourceResponse errorResponse(int statusCode, String reason) {
        return new WebResourceResponse(
                "text/plain",
                "UTF-8",
                statusCode,
                reason,
                Collections.emptyMap(),
                new ByteArrayInputStream(new byte[0]));
    }

    private void saveCsv(String csv) {
        pendingCsv = csv;
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("text/csv");
        intent.putExtra(Intent.EXTRA_TITLE, "NgoSMIS_results.csv");
        try {
            startActivityForResult(intent, CREATE_CSV_REQUEST);
        } catch (ActivityNotFoundException error) {
            pendingCsv = null;
            Toast.makeText(this, "No file picker is available to save the CSV.", Toast.LENGTH_LONG).show();
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != CREATE_CSV_REQUEST) {
            return;
        }
        if (resultCode == RESULT_OK && data != null && data.getData() != null && pendingCsv != null) {
            Uri destination = data.getData();
            try (OutputStream output = getContentResolver().openOutputStream(destination)) {
                if (output == null) {
                    throw new IOException("Unable to open the selected file.");
                }
                output.write(pendingCsv.getBytes(StandardCharsets.UTF_8));
                Toast.makeText(this, "Results CSV saved.", Toast.LENGTH_SHORT).show();
            } catch (IOException error) {
                Toast.makeText(this, "Could not save the CSV file.", Toast.LENGTH_LONG).show();
            }
        }
        pendingCsv = null;
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    public static final class AndroidBridge {
        private final WeakReference<MainActivity> activityReference;

        AndroidBridge(MainActivity activity) {
            activityReference = new WeakReference<>(activity);
        }

        @JavascriptInterface
        public void saveCsv(String csv) {
            MainActivity activity = activityReference.get();
            if (activity != null) {
                activity.runOnUiThread(() -> activity.saveCsv(csv));
            }
        }
    }
}
