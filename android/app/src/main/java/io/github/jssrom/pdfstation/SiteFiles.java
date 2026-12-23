package io.github.jssrom.pdfstation;

import android.content.res.AssetManager;
import android.net.Uri;
import android.webkit.WebResourceResponse;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

/**
 * Answers every request of the page from inside the app: the built site (assets/site) and the files that
 * another app shared. Any other address is refused here, and could not be reached anyway, because the app
 * has no permission to use the internet.
 */
final class SiteFiles {
    static final String HOST = "localhost";
    static final String ADDRESS = "https://" + HOST + "/";

    private static final String SHARED = "/__app/shared";

    /** Stricter than the website's own rules: no address outside the app is allowed at all. */
    private static final String RULES = String.join("; ",
            "default-src 'self'",
            "script-src 'self' 'wasm-unsafe-eval'",
            "style-src 'self' 'unsafe-inline'",
            "img-src 'self' blob: data:",
            "font-src 'self' data:",
            "media-src 'self' blob:",
            "worker-src 'self' blob:",
            "connect-src 'self' blob: data:",
            "object-src 'none'",
            "base-uri 'self'",
            "form-action 'none'",
            "frame-ancestors 'none'");

    private static final Map<String, String> TYPES = Map.ofEntries(
            Map.entry("html", "text/html"),
            Map.entry("js", "text/javascript"),
            Map.entry("mjs", "text/javascript"),
            Map.entry("css", "text/css"),
            Map.entry("json", "application/json"),
            Map.entry("txt", "text/plain"),
            Map.entry("wasm", "application/wasm"),
            Map.entry("svg", "image/svg+xml"),
            Map.entry("png", "image/png"),
            Map.entry("jpg", "image/jpeg"),
            Map.entry("webp", "image/webp"),
            Map.entry("ico", "image/x-icon"),
            Map.entry("woff2", "font/woff2"),
            Map.entry("ttf", "font/ttf"),
            Map.entry("otf", "font/otf"),
            Map.entry("pdf", "application/pdf"));

    private final AssetManager assets;
    private final SharedFiles shared;

    SiteFiles(AssetManager assets, SharedFiles shared) {
        this.assets = assets;
        this.shared = shared;
    }

    /** Null means that WebView answers by itself, which is only right for data that is already in the page. */
    WebResourceResponse answer(Uri url) {
        String scheme = url.getScheme();
        if ("data".equals(scheme) || "blob".equals(scheme)) return null;
        String path = url.getPath();
        if (!"https".equals(scheme) || !HOST.equals(url.getAuthority()) || path == null) {
            return empty(403, "Forbidden");
        }
        try {
            if (path.equals(SHARED)) {
                byte[] list = shared.take(SHARED).getBytes(StandardCharsets.UTF_8);
                return found("application/json", new ByteArrayInputStream(list));
            }
            if (path.startsWith(SHARED + "/")) {
                return found("application/octet-stream", shared.open(path.substring(SHARED.length() + 1)));
            }
            return found(typeOf(path), openAsset(path));
        } catch (IOException | RuntimeException notThere) {
            return empty(404, "Not Found");
        }
    }

    private InputStream openAsset(String path) throws IOException {
        String name = path.endsWith("/") ? path + "index.html" : path;
        if (name.contains("..")) throw new IOException("not a file of the site");
        // Android's build unpacks files that end in .gz, so they are stored as .gz_ (scripts/build-android-site.mjs).
        if (name.endsWith(".gz")) name += "_";
        return assets.open("site" + name, AssetManager.ACCESS_STREAMING);
    }

    private static String typeOf(String path) {
        if (path.endsWith("/")) return "text/html";
        String ending = path.substring(path.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
        return TYPES.getOrDefault(ending, "application/octet-stream");
    }

    private static WebResourceResponse found(String type, InputStream content) {
        return new WebResourceResponse(type, type.startsWith("text/") ? "utf-8" : null, 200, "OK", headers(), content);
    }

    private static WebResourceResponse empty(int status, String reason) {
        return new WebResourceResponse("text/plain", "utf-8", status, reason, headers(), new ByteArrayInputStream(new byte[0]));
    }

    private static Map<String, String> headers() {
        Map<String, String> headers = new HashMap<>();
        headers.put("Content-Security-Policy", RULES);
        headers.put("Cache-Control", "no-store");
        headers.put("Referrer-Policy", "no-referrer");
        headers.put("X-Content-Type-Options", "nosniff");
        return headers;
    }
}
