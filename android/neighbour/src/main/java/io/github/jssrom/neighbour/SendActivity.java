package io.github.jssrom.neighbour;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;

import java.util.ArrayList;

/** Shares files the way a chat app does: `am start -n …/.SendActivity --es action SEND --es files a.pdf,b.pdf`. */
public final class SendActivity extends Activity {
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        String action = getIntent().getStringExtra("action");
        ArrayList<Uri> files = new ArrayList<>();
        for (String name : getIntent().getStringExtra("files").split(",")) {
            files.add(new Uri.Builder().scheme("content").authority("io.github.jssrom.neighbour.files").appendPath(name).build());
        }
        Intent intent = new Intent("android.intent.action." + action).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        if (action.equals("VIEW")) intent.setDataAndType(files.get(0), "application/pdf");
        else intent.setType("application/pdf");
        if (action.equals("SEND")) intent.putExtra(Intent.EXTRA_STREAM, files.get(0));
        if (action.equals("SEND_MULTIPLE")) intent.putParcelableArrayListExtra(Intent.EXTRA_STREAM, files);
        startActivity(intent.setPackage("io.github.jssrom.pdfstation.test"));
        finish();
    }
}
