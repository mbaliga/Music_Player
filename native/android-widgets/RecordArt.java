package com.runout.app;

import android.graphics.Bitmap;
import android.graphics.BitmapShader;
import android.graphics.Canvas;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.RadialGradient;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.SweepGradient;

import com.asystemofcells.widgetkit.Art;

/** A record: grooves already played lie flat and dark, the ones to come still catch the light. The label wears the album's cover. */
final class RecordArt implements Art {
    private final Bitmap cover;
    private final float played;

    RecordArt(Bitmap cover, float played) { this.cover = cover; this.played = Math.max(0, Math.min(1, played)); }

    @Override public void draw(Canvas c, int w, int h, float dp, boolean night) {
        float r = Math.min(w, h) / 2f - dp, x = w / 2f, y = h / 2f, label = r * .38f;
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
        p.setColor(night ? 0xFF17171B : 0xFF0C0C0F);
        c.drawCircle(x, y, r, p);
        // two soft bands of light, as on real vinyl
        p.setShader(new SweepGradient(x, y, new int[] {0x00FFFFFF, 0x2EFFFFFF, 0x00FFFFFF, 0x00FFFFFF, 0x24FFFFFF, 0x00FFFFFF, 0x00FFFFFF}, new float[] {.02f, .1f, .2f, .5f, .6f, .7f, 1f}));
        c.drawCircle(x, y, r, p);
        p.setShader(null);
        p.setStyle(Paint.Style.STROKE);
        float edge = r - 3 * dp, end = label + 4 * dp, needle = edge - (edge - end) * played;
        for (float g = end; g <= edge; g += 2.6f * dp) {
            p.setStrokeWidth(Math.max(1f, .6f * dp));
            p.setColor(g > needle ? 0x10FFFFFF : 0x30FFFFFF);
            c.drawCircle(x, y, g, p);
        }
        if (played > 0) {
            p.setColor(0xFFA593FF);
            p.setStrokeWidth(1.8f * dp);
            c.drawCircle(x, y, needle, p);
        }
        if (night) { p.setColor(0x33FFFFFF); p.setStrokeWidth(dp); c.drawCircle(x, y, r - dp / 2, p); }
        p.setStyle(Paint.Style.FILL);
        if (cover != null) {
            BitmapShader s = new BitmapShader(cover, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP);
            Matrix m = new Matrix();
            m.setRectToRect(new RectF(0, 0, cover.getWidth(), cover.getHeight()), new RectF(x - label, y - label, x + label, y + label), Matrix.ScaleToFit.FILL);
            s.setLocalMatrix(m);
            p.setShader(s);
        } else p.setShader(new RadialGradient(x - label * .3f, y - label * .4f, label * 1.5f, 0xFFB9ABFF, 0xFF7867E6, Shader.TileMode.CLAMP));
        c.drawCircle(x, y, label, p);
        p.setShader(null);
        p.setColor(night ? 0xFF07070A : 0xFFFFFFFF);
        c.drawCircle(x, y, Math.max(1.6f * dp, label * .09f), p);
    }
}
