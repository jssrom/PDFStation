package io.github.jssrom.neighbour;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.FileUtils;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

/** Offers the test files of the project (tests/fixtures/redaction). */
public final class Files extends ContentProvider {
    @Override
    public boolean onCreate() {
        return true;
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        File copy = new File(getContext().getCacheDir(), uri.getLastPathSegment());
        try (InputStream in = getContext().getAssets().open(uri.getLastPathSegment()); OutputStream out = new FileOutputStream(copy)) {
            FileUtils.copy(in, out);
        } catch (IOException failed) {
            throw new FileNotFoundException(failed.getMessage());
        }
        return ParcelFileDescriptor.open(copy, ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override
    public Cursor query(Uri uri, String[] columns, String where, String[] values, String order) {
        MatrixCursor answer = new MatrixCursor(new String[] {OpenableColumns.DISPLAY_NAME});
        answer.addRow(new Object[] {uri.getLastPathSegment()});
        return answer;
    }

    @Override
    public String getType(Uri uri) {
        return "application/pdf";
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
