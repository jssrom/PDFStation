package io.github.jssrom.pdfstation;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.webkit.MimeTypeMap;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ServiceWorkerController;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/** One window that shows PDF Station from inside the app, and takes in what other apps share with it. */
public final class MainActivity extends Activity {
    private static final int PICK_FILES = 1;
    private static final int USE_CAMERA = 2;
    /** The oldest browser part that the site is built for. */
    private static final int OLDEST_WEBVIEW = 111;

    private FrameLayout root;
    private WebView web;
    private WebView printing;
    private SharedFiles shared;
    private SiteFiles site;
    private ValueCallback<Uri[]> waitingForFiles;
    private PermissionRequest waitingForCamera;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        shared = new SharedFiles(getContentResolver(), ResultProvider.authority(this));
        site = new SiteFiles(getAssets(), shared);
        boolean fromHistory = (getIntent().getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0;
        if (state == null && !fromHistory) shared.add(getIntent());
        new Thread(() -> PageDoors.deleteOldResults(ResultProvider.folder(this))).start();

        root = new FrameLayout(this);
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return WindowInsets.CONSUMED;
            }
            return view.onApplyWindowInsets(insets);
        });
        setContentView(root);
        colourBars((getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES);

        if (webViewVersion() < OLDEST_WEBVIEW) {
            TextView message = new TextView(this);
            message.setText(R.string.webview_too_old);
            message.setTextSize(18);
            message.setGravity(Gravity.CENTER);
            message.setPadding(64, 64, 64, 64);
            root.addView(message);
            return;
        }
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
        ServiceWorkerController.getInstance().getServiceWorkerWebSettings().setBlockNetworkLoads(true);
        openPage();
    }

    /** A new share or "open with" while the app is already open. */
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (shared.add(intent) && web != null) {
            web.evaluateJavascript("window.dispatchEvent(new Event('pdfstation:shared'))", null);
        }
    }

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"}) // only the app's own files ever run in it
    private void openPage() {
        web = new WebView(this);
        web.setBackgroundColor(Color.TRANSPARENT);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false); // the camera's picture starts by itself
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setGeolocationEnabled(false);
        settings.setBlockNetworkLoads(true); // already so without the permission; said again here
        web.addJavascriptInterface(new PageDoors(this), "PdfStationApp");
        web.setWebViewClient(new Pages());
        web.setWebChromeClient(new Questions());
        root.addView(web, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        web.loadUrl(SiteFiles.ADDRESS);
    }

    private final class Pages extends WebViewClient {
        @Override
        public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
            return site.answer(request.getUrl());
        }

        /** Links to other places open in the person's browser, and only when they were tapped. */
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            if ("https".equals(url.getScheme()) && SiteFiles.HOST.equals(url.getAuthority())) return false;
            if (request.hasGesture() && "https".equals(url.getScheme())) {
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE));
                } catch (ActivityNotFoundException noBrowser) {
                    // nothing to open it with
                }
            }
            return true;
        }

        /** Android ended the page's process, usually because memory ran out. Start it again instead of closing. */
        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            if (view != web) return true;
            root.removeView(web);
            web.destroy();
            openPage();
            return true;
        }
    }

    private final class Questions extends WebChromeClient {
        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            answerFiles(null);
            waitingForFiles = callback;
            List<String> types = mimeTypes(params.getAcceptTypes());
            Intent pick = new Intent(Intent.ACTION_GET_CONTENT)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(types.size() == 1 ? types.get(0) : "*/*")
                    .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
            if (types.size() > 1) pick.putExtra(Intent.EXTRA_MIME_TYPES, types.toArray(new String[0]));
            try {
                startActivityForResult(pick, PICK_FILES);
            } catch (ActivityNotFoundException noFilesApp) {
                answerFiles(null);
            }
            return true;
        }

        @Override
        public void onPermissionRequest(PermissionRequest request) {
            boolean camera = Arrays.asList(request.getResources()).contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE);
            if (!camera || !SiteFiles.HOST.equals(request.getOrigin().getAuthority())) {
                request.deny();
            } else if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                request.grant(new String[] {PermissionRequest.RESOURCE_VIDEO_CAPTURE});
            } else {
                waitingForCamera = request;
                requestPermissions(new String[] {Manifest.permission.CAMERA}, USE_CAMERA);
            }
        }
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] permissions, int[] answers) {
        super.onRequestPermissionsResult(code, permissions, answers);
        if (code != USE_CAMERA || waitingForCamera == null) return;
        if (answers.length > 0 && answers[0] == PackageManager.PERMISSION_GRANTED) {
            waitingForCamera.grant(new String[] {PermissionRequest.RESOURCE_VIDEO_CAPTURE});
        } else {
            waitingForCamera.deny();
        }
        waitingForCamera = null;
    }

    @Override
    protected void onActivityResult(int code, int answer, Intent data) {
        super.onActivityResult(code, answer, data);
        if (code != PICK_FILES) return;
        Set<Uri> picked = new LinkedHashSet<>();
        if (answer == RESULT_OK && data != null) {
            ClipData clip = data.getClipData();
            for (int i = 0; clip != null && i < clip.getItemCount(); i++) picked.add(clip.getItemAt(i).getUri());
            if (data.getData() != null) picked.add(data.getData());
        }
        picked.removeIf(uri -> uri == null || !"content".equals(uri.getScheme()));
        answerFiles(picked.isEmpty() ? null : picked.toArray(new Uri[0]));
    }

    private void answerFiles(Uri[] files) {
        if (waitingForFiles != null) waitingForFiles.onReceiveValue(files);
        waitingForFiles = null;
    }

    /** "application/pdf,.jpg" becomes the kinds of files that Android knows. An empty list means any file. */
    private static List<String> mimeTypes(String[] accepted) {
        Set<String> types = new LinkedHashSet<>();
        for (String entry : String.join(",", accepted).split(",")) {
            String wanted = entry.trim();
            if (wanted.isEmpty()) continue;
            String type = wanted.startsWith(".")
                    ? MimeTypeMap.getSingleton().getMimeTypeFromExtension(wanted.substring(1).toLowerCase(java.util.Locale.ROOT))
                    : wanted;
            if (type == null) return new ArrayList<>(); // unknown to Android: show every file
            types.add(type);
        }
        return new ArrayList<>(types);
    }

    /** Prints a page that PDF Station made. It has no scripts and, like the rest, no internet. */
    void print(String html, String title) {
        printing = new WebView(this);
        printing.getSettings().setBlockNetworkLoads(true);
        printing.getSettings().setAllowFileAccess(false);
        printing.getSettings().setAllowContentAccess(false);
        printing.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return site.answer(request.getUrl());
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                getSystemService(PrintManager.class).print(title, view.createPrintDocumentAdapter(title), new PrintAttributes.Builder().build());
            }
        });
        printing.loadDataWithBaseURL(SiteFiles.ADDRESS, html, "text/html", "utf-8", null);
    }

    /** The bars above and below take the colour of the page (--bg-app in tokens.css). */
    @SuppressWarnings("deprecation") // from Android 15 on, the page's own background shows behind the bars
    void colourBars(boolean dark) {
        int colour = Color.parseColor(dark ? "#090F1D" : "#F3F6FA");
        root.setBackgroundColor(colour);
        if (Build.VERSION.SDK_INT < 35) {
            getWindow().setStatusBarColor(colour);
            getWindow().setNavigationBarColor(colour);
        }
        if (Build.VERSION.SDK_INT >= 30) {
            int light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            WindowInsetsController bars = getWindow().getInsetsController();
            if (bars != null) bars.setSystemBarsAppearance(dark ? 0 : light, light);
        } else {
            getWindow().getDecorView().setSystemUiVisibility(dark ? 0 : View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        }
    }

    private static int webViewVersion() {
        PackageInfo info = WebView.getCurrentWebViewPackage();
        if (info == null || info.versionName == null) return 0;
        try {
            return Integer.parseInt(info.versionName.split("\\.")[0]);
        } catch (NumberFormatException unknown) {
            return OLDEST_WEBVIEW;
        }
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack();
        else moveTaskToBack(true); // like Home: the open files stay
    }

    @Override
    protected void onDestroy() {
        answerFiles(null);
        if (web != null) web.destroy();
        super.onDestroy();
    }
}
