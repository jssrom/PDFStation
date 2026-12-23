package io.github.jssrom.pdfstation;

import android.content.ClipData;
import android.content.ComponentName;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.net.Uri;
import android.os.Environment;
import android.os.FileUtils;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.widget.Toast;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;

/**
 * What the page may ask of the phone (`window.PdfStationApp`, see src/pwa/androidApp.ts): put a finished file
 * into Downloads, open the share menu or the print dialog with it, and colour the bars. It cannot read
 * anything from the phone.
 */
final class PageDoors {
    private static final class Result {
        final File file;
        final String type;
        final OutputStream out;

        Result(File file, String type) throws IOException {
            this.file = file;
            this.type = type;
            this.out = new FileOutputStream(file);
        }
    }

    private final MainActivity activity;
    private final Map<String, Result> open = new HashMap<>();

    PageDoors(MainActivity activity) {
        this.activity = activity;
    }

    @JavascriptInterface
    public synchronized String begin(String fileName, String mimeType) {
        String id = UUID.randomUUID().toString();
        File folder = new File(ResultProvider.folder(activity), id);
        try {
            if (!folder.mkdirs()) return "";
            open.put(id, new Result(new File(folder, safeName(fileName)), mimeType.isEmpty() ? "application/octet-stream" : mimeType));
            return id;
        } catch (IOException noRoom) {
            deleteFolder(folder);
            return "";
        }
    }

    @JavascriptInterface
    public synchronized boolean write(String id, String piece) {
        Result result = open.get(id);
        if (result == null) return false;
        try {
            result.out.write(Base64.decode(piece, Base64.DEFAULT));
            return true;
        } catch (IOException | IllegalArgumentException failed) {
            return false;
        }
    }

    @JavascriptInterface
    public synchronized boolean save(String id, String message) {
        Result result = finish(id);
        if (result == null) return false;
        try {
            copyToDownloads(result);
        } catch (IOException | RuntimeException failed) {
            return false;
        } finally {
            deleteFolder(result.file.getParentFile());
        }
        activity.runOnUiThread(() -> Toast.makeText(activity, message, Toast.LENGTH_LONG).show());
        return true;
    }

    @JavascriptInterface
    public synchronized boolean share(String id) {
        Result result = finish(id);
        if (result == null) return false;
        Uri address = ResultProvider.addressOf(activity, id, result.file.getName());
        Intent send = new Intent(Intent.ACTION_SEND)
                .setType(result.type)
                .putExtra(Intent.EXTRA_STREAM, address)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        send.setClipData(ClipData.newRawUri(result.file.getName(), address));
        Intent menu = Intent.createChooser(send, null)
                .putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, new ComponentName[] {activity.getComponentName()});
        activity.runOnUiThread(() -> activity.startActivity(menu));
        return true;
    }

    @JavascriptInterface
    public synchronized void cancel(String id) {
        Result result = finish(id);
        if (result != null) deleteFolder(result.file.getParentFile());
    }

    @JavascriptInterface
    public void print(String html, String title) {
        activity.runOnUiThread(() -> activity.print(html, title));
    }

    @JavascriptInterface
    public void theme(boolean dark) {
        activity.runOnUiThread(() -> activity.colourBars(dark));
    }

    private Result finish(String id) {
        Result result = open.remove(id);
        if (result == null) return null;
        try {
            result.out.close();
            return result;
        } catch (IOException failed) {
            deleteFolder(result.file.getParentFile());
            return null;
        }
    }

    private void copyToDownloads(Result result) throws IOException {
        ContentResolver resolver = activity.getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.MediaColumns.DISPLAY_NAME, result.file.getName());
        values.put(MediaStore.MediaColumns.MIME_TYPE, result.type);
        values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
        values.put(MediaStore.MediaColumns.IS_PENDING, 1);
        Uri place = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        if (place == null) throw new IOException("Downloads did not take the file");
        try (InputStream in = new FileInputStream(result.file); OutputStream out = resolver.openOutputStream(place)) {
            if (out == null) throw new IOException("Downloads did not open");
            FileUtils.copy(in, out);
        } catch (IOException | RuntimeException failed) {
            resolver.delete(place, null, null);
            throw failed;
        }
        ContentValues done = new ContentValues();
        done.put(MediaStore.MediaColumns.IS_PENDING, 0);
        resolver.update(place, done, null, null);
    }

    /** One plain file name: no folders, no hidden files, no signs that Android refuses. */
    static String safeName(String wanted) {
        String name = wanted.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").replaceAll("^[.\\s]+", "").trim();
        if (name.length() > 120) {
            int dot = name.lastIndexOf('.');
            String ending = dot > 0 && name.length() - dot <= 10 ? name.substring(dot) : "";
            name = name.substring(0, 120 - ending.length()) + ending;
        }
        return name.isEmpty() ? "file" : name;
    }

    /** Files that were shared stay until the next day, because the other app may still be reading them. */
    static void deleteOldResults(File folder) {
        File[] results = folder.listFiles();
        if (results == null) return;
        long yesterday = System.currentTimeMillis() - 24L * 60 * 60 * 1000;
        for (File result : results) {
            if (result.lastModified() < yesterday) deleteFolder(result);
        }
    }

    private static void deleteFolder(File folder) {
        File[] files = folder == null ? null : folder.listFiles();
        if (files != null) for (File file : files) file.delete();
        if (folder != null) folder.delete();
    }
}
