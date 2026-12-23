package io.github.jssrom.pdfstation;

import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * The files that another app shared with PDF Station, or that were opened with it. Only their addresses are
 * kept here. The page reads each file straight from the other app, and nothing is copied on the way.
 */
final class SharedFiles {
    private static final int MOST = 100;

    private final ContentResolver resolver;
    private final String ownResults;
    private final List<Uri> waiting = new ArrayList<>();
    private final Map<String, Uri> handedOut = new HashMap<>();

    SharedFiles(ContentResolver resolver, String ownResults) {
        this.resolver = resolver;
        this.ownResults = ownResults;
    }

    /** True when the intent brought at least one file. */
    synchronized boolean add(Intent intent) {
        boolean added = false;
        for (Uri uri : filesOf(intent)) {
            // Only what another app offers. A path on the phone, or a file of this app, could be a trick.
            if (!"content".equals(uri.getScheme()) || ownResults.equals(uri.getAuthority())) continue;
            if (waiting.size() >= MOST) break;
            waiting.add(uri);
            added = true;
        }
        return added;
    }

    /** The list of waiting files as JSON. Each one is given out once, so reloading the page adds nothing again. */
    synchronized String take(String path) {
        JSONArray list = new JSONArray();
        if (!waiting.isEmpty()) handedOut.clear();
        for (Uri uri : waiting) {
            String id = UUID.randomUUID().toString();
            try {
                JSONObject entry = new JSONObject();
                entry.put("url", path + "/" + id);
                entry.put("name", nameOf(uri));
                entry.put("type", typeOf(uri));
                list.put(entry);
                handedOut.put(id, uri);
            } catch (JSONException impossible) {
                throw new IllegalStateException(impossible);
            }
        }
        waiting.clear();
        return list.toString();
    }

    InputStream open(String id) throws IOException {
        Uri uri;
        synchronized (this) {
            uri = handedOut.get(id);
        }
        InputStream content = uri == null ? null : resolver.openInputStream(uri);
        if (content == null) throw new FileNotFoundException(id);
        return content;
    }

    @SuppressWarnings("deprecation") // the newer forms need Android 13
    private static Set<Uri> filesOf(Intent intent) {
        Set<Uri> files = new LinkedHashSet<>();
        try {
            String action = intent.getAction();
            if (Intent.ACTION_VIEW.equals(action)) {
                if (intent.getData() != null) files.add(intent.getData());
            } else if (Intent.ACTION_SEND.equals(action) || Intent.ACTION_SEND_MULTIPLE.equals(action)) {
                if (Intent.ACTION_SEND.equals(action)) {
                    Uri one = intent.getParcelableExtra(Intent.EXTRA_STREAM);
                    if (one != null) files.add(one);
                } else {
                    List<Uri> several = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
                    if (several != null) files.addAll(several);
                }
                ClipData clip = intent.getClipData();
                for (int i = 0; clip != null && i < clip.getItemCount(); i++) {
                    if (clip.getItemAt(i).getUri() != null) files.add(clip.getItemAt(i).getUri());
                }
            }
        } catch (RuntimeException broken) {
            // The other app sent something that is not a file. Keep what was readable.
        }
        files.remove(null);
        return files;
    }

    private String nameOf(Uri uri) {
        try (Cursor row = resolver.query(uri, new String[] {OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (row != null && row.moveToFirst() && row.getString(0) != null) return row.getString(0);
        } catch (RuntimeException noAnswer) {
            // Some apps do not give a name.
        }
        return "application/pdf".equals(typeOf(uri)) ? "shared.pdf" : "shared";
    }

    private String typeOf(Uri uri) {
        try {
            String type = resolver.getType(uri);
            return type == null ? "" : type;
        } catch (RuntimeException noAnswer) {
            return "";
        }
    }
}
