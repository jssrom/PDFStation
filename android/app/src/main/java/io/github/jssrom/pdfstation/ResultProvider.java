package io.github.jssrom.pdfstation;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import android.webkit.MimeTypeMap;

import java.io.File;
import java.io.FileNotFoundException;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

/** Lets the app that the person picked in the share menu read one finished file. Reading only. */
public final class ResultProvider extends ContentProvider {

    /** Finished files wait here, each in a folder of its own. Android may empty this place at any time. */
    static File folder(Context context) {
        return new File(context.getCacheDir(), "results");
    }

    static String authority(Context context) {
        return context.getPackageName() + ".results";
    }

    static Uri addressOf(Context context, String id, String name) {
        return new Uri.Builder().scheme("content").authority(authority(context)).appendPath(id).appendPath(name).build();
    }

    /** Finds the file without building a path from the text of the address. */
    private File find(Uri uri) throws FileNotFoundException {
        List<String> parts = uri.getPathSegments();
        if (parts.size() == 2) {
            try {
                File[] files = new File(folder(getContext()), UUID.fromString(parts.get(0)).toString()).listFiles();
                if (files != null && files.length == 1 && files[0].getName().equals(parts.get(1))) return files[0];
            } catch (IllegalArgumentException notAnId) {
                // falls through
            }
        }
        throw new FileNotFoundException("no such result");
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (!"r".equals(mode)) throw new FileNotFoundException("reading only");
        return ParcelFileDescriptor.open(find(uri), ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override
    public Cursor query(Uri uri, String[] columns, String where, String[] values, String order) {
        String[] wanted = columns != null ? columns : new String[] {OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
        MatrixCursor answer = new MatrixCursor(wanted, 1);
        try {
            File file = find(uri);
            Object[] row = new Object[wanted.length];
            for (int i = 0; i < wanted.length; i++) {
                if (OpenableColumns.DISPLAY_NAME.equals(wanted[i])) row[i] = file.getName();
                else if (OpenableColumns.SIZE.equals(wanted[i])) row[i] = file.length();
            }
            answer.addRow(row);
        } catch (FileNotFoundException gone) {
            // an empty answer
        }
        return answer;
    }

    @Override
    public String getType(Uri uri) {
        String name = uri.getLastPathSegment();
        String ending = name == null ? "" : name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
        String type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ending);
        return type != null ? type : "application/octet-stream";
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        throw new UnsupportedOperationException();
    }

    @Override
    public int delete(Uri uri, String where, String[] values) {
        throw new UnsupportedOperationException();
    }

    @Override
    public int update(Uri uri, ContentValues change, String where, String[] values) {
        throw new UnsupportedOperationException();
    }
}
