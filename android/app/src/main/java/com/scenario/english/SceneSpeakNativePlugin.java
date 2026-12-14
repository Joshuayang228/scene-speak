package com.scenario.english;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;

/**
 * SceneSpeak 轻量原生能力桥接插件：
 * 1. startKeepAlive / stopKeepAlive：熄屏后台连播保活
 * 2. shareJsonBackup：将场景库 JSON 写入缓存目录并通过系统 FileProvider 拉起原生分享面板
 */
@CapacitorPlugin(name = "SceneSpeakNative")
public class SceneSpeakNativePlugin extends Plugin {

    @PluginMethod
    public void startKeepAlive(PluginCall call) {
        String title = call.getString("title", "场景口语 · 连播中");
        Context ctx = getContext();
        Intent intent = new Intent(ctx, AudioKeepAliveService.class);
        intent.setAction(AudioKeepAliveService.ACTION_START);
        intent.putExtra(AudioKeepAliveService.EXTRA_TITLE, title);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            ctx.startForegroundService(intent);
        } else {
            ctx.startService(intent);
        }
        call.resolve();
    }

    @PluginMethod
    public void stopKeepAlive(PluginCall call) {
        Context ctx = getContext();
        Intent intent = new Intent(ctx, AudioKeepAliveService.class);
        intent.setAction(AudioKeepAliveService.ACTION_STOP);
        ctx.startService(intent);
        call.resolve();
    }

    @PluginMethod
    public void shareJsonBackup(PluginCall call) {
        String rawName = call.getString("fileName", "scenespeak-backup.json");
        String content = call.getString("content");
        if (content == null) {
            call.reject("备份内容不能为空");
            return;
        }
        // 防路径穿越：仅保留单文件名段
        String safeName = new File(rawName).getName();
        if (!safeName.endsWith(".json")) {
            safeName = safeName + ".json";
        }

        try {
            Context ctx = getContext();
            File outFile = new File(ctx.getCacheDir(), safeName);
            try (FileOutputStream fos = new FileOutputStream(outFile)) {
                fos.write(content.getBytes(StandardCharsets.UTF_8));
            }
            Uri uri = FileProvider.getUriForFile(
                ctx,
                ctx.getPackageName() + ".fileprovider",
                outFile
            );
            Intent shareIntent = new Intent(Intent.ACTION_SEND);
            shareIntent.setType("application/json");
            shareIntent.putExtra(Intent.EXTRA_STREAM, uri);
            shareIntent.putExtra(Intent.EXTRA_SUBJECT, safeName);
            shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

            Intent chooser = Intent.createChooser(shareIntent, "分享或保存 SceneSpeak 备份");
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(chooser);

            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception ex) {
            call.reject("无法拉起系统分享：" + ex.getMessage());
        }
    }
}
