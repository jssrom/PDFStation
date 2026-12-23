package io.github.jssrom.neighbour;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.FileUtils;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;

/** Keeps what PDF Station shared, so that the test can look at it: `run-as … cat files/received.pdf`. */
public final class ReceiveActivity extends Activity {
    @Override
    @SuppressWarnings("deprecation")
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        Uri file = getIntent().getParcelableExtra(Intent.EXTRA_STREAM);
        try (InputStream in = getContentResolver().openInputStream(file); OutputStream out = openFileOutput("received.pdf", MODE_PRIVATE)) {
            FileUtils.copy(in, out);
        } catch (IOException failed) {
            throw new IllegalStateException(failed);
        }
        finish();
    }
}
