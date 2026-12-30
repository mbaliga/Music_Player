package com.runout.app;

import android.graphics.Canvas;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RadialGradient;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.Typeface;

import com.asystemofcells.widgetkit.Art;

/**
 * The owner's mixtape card (HTML, 8 Aug 2026), drawn for any size: brushed metal, the RUNOUT wordmark, a pitch black cap that reads BALIGA,
 * a tan label with orange, red and white columns, the tape's name by hand. The two packs hold as much tape as has really been played.
 */
final class CassetteArt implements Art {
    private final String name;
    private final float wound;
    private final int ink;

    /** @param wound 0 to 1, how much of the side has played. @param ink the pen's colour, 0 for the usual brown */
    CassetteArt(String name, float wound, int ink) { this.name = name; this.wound = Math.max(0, Math.min(1, wound)); this.ink = ink == 0 ? 0xFF3A2412 : ink | 0xFF000000; }

    @Override public boolean differsAtNight() { return false; }
    @Override public float aspect() { return 730f / 355f; }

    @Override public void draw(Canvas c, int w, int h, float dp, boolean night) {
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
        // the metal
        p.setColor(0xFF000000); p.setShader(new LinearGradient(0, 0, w * .35f, h, new int[] {0xFFE7ECF4, 0xFFCCD4E4, 0xFFA7B1CB, 0xFFD5DAE8}, new float[] {0, .35f, .6f, 1}, Shader.TileMode.CLAMP));
        c.drawRect(0, 0, w, h, p);
        p.setShader(null);
        p.setColor(0x14FFFFFF);
        p.setStrokeWidth(dp);
        for (float x = -h; x < w; x += 4 * dp) c.drawLine(x, h, x + h * .47f, 0, p);

        // the wordmark, shown when there is height for it
        boolean brand = h >= 118 * dp;
        float top = 10 * dp;
        if (brand) {
            Paint t = new Paint(Paint.ANTI_ALIAS_FLAG);
            t.setTypeface(Typeface.create("sans-serif-black", Typeface.ITALIC));
            t.setTextAlign(Paint.Align.CENTER);
            t.setLetterSpacing(.04f);
            t.setTextSize(Math.min(30 * dp, h * .16f));
            while (t.measureText("RUNOUT") > w * .74f) t.setTextSize(t.getTextSize() - dp);      // the launcher crops a little off the sides
            float base = 8 * dp + t.getTextSize();
            t.setColor(0x80FFFFFF); c.drawText("RUNOUT", w / 2f, base + dp, t);
            t.setColor(0xFF2B2B2E); c.drawText("RUNOUT", w / 2f, base, t);
            top = base + 8 * dp;
        }

        // the cassette, kept to its own proportions
        float m = (w < h ? 8 : 12) * dp, cw = w - 2 * m, ch = h - top - 12 * dp;
        if (ch > cw * .62f) { float nh = cw * .62f; top += (ch - nh) / 2; ch = nh; }
        if (cw > ch * 2.9f) { float nw = ch * 2.9f; m += (cw - nw) / 2; cw = nw; }
        RectF shell = new RectF(m, top, m + cw, top + ch);
        float r = 10 * dp;
        p.setColor(0x33000000);
        c.drawRoundRect(new RectF(shell.left, shell.top + 3 * dp, shell.right, shell.bottom + 3 * dp), r, r, p);
        c.save();
        Path clip = new Path();
        clip.addRoundRect(shell, r, r, Path.Direction.CW);
        c.clipPath(clip);
        float cap = cw * .21f;
        p.setColor(0xFF000000); p.setShader(new LinearGradient(shell.left, shell.top, shell.left + cap * .4f, shell.bottom, new int[] {0xFF1A1A1A, 0xFF060606, 0xFF000000}, new float[] {0, .4f, 1}, Shader.TileMode.CLAMP));
        c.drawRect(shell.left, shell.top, shell.left + cap, shell.bottom, p);
        RectF face = new RectF(shell.left + cap, shell.top, shell.right, shell.bottom);
        p.setColor(0xFF000000); p.setShader(new LinearGradient(face.left, 0, face.right, ch * .2f, new int[] {0xFFF2E4BA, 0xFFECDBA4, 0xFFE6D196, 0xFFCCB175}, new float[] {0, .38f, .55f, 1}, Shader.TileMode.CLAMP));
        c.drawRect(face, p);
        p.setShader(null);

        // the columns
        float unit = Math.max(face.width() / 24f, 5 * dp) / 5f, x = face.left + face.width() * .38f;
        int[] ink4 = {0xFFE2793A, 0xFFF5EDE0, 0xFFB23B30, 0xFFF5EDE0};
        float[] wide = {5, 1, 4.6f, 1};
        for (int i = 0; x < face.right; i++) { p.setColor(ink4[i % 4]); c.drawRect(x, face.top, x + unit * wide[i % 4] + .5f, face.bottom, p); x += unit * wide[i % 4]; }

        // the reels: the left pack empties into the right one
        float cy = face.top + ch * .66f, most = Math.min(ch * .29f, face.width() * .17f), hub = most * .42f;
        float l = (float) Math.sqrt(hub * hub * 2.2 + (most * most - hub * hub * 2.2) * (1 - wound)), q = (float) Math.sqrt(hub * hub * 2.2 + (most * most - hub * hub * 2.2) * wound);
        reel(c, p, face.left + face.width() * .28f, cy, l, hub, dp);
        reel(c, p, face.left + face.width() * .72f, cy, q, hub, dp);

        // the name, by hand
        Paint t = new Paint(Paint.ANTI_ALIAS_FLAG);
        t.setTypeface(Typeface.create("cursive", Typeface.BOLD));
        t.setTextSize(Math.min(24 * dp, ch * .24f));
        float room = face.width() * .9f;
        String s = name;
        while (t.measureText(s) > room && t.getTextSize() > 13 * dp) t.setTextSize(t.getTextSize() - dp);
        if (t.measureText(s) > room) s = s.substring(0, t.breakText(s, true, room - t.measureText("…"), null)).trim() + "…";
        float nx = face.left + face.width() * .055f, ny = face.top + ch * .26f, nw = t.measureText(s);
        // a strip of label paper under the words, so they read over the columns
        p.setColor(0xFFF2E7C6);
        c.save();
        c.rotate(-2.5f, nx, ny);
        c.drawRoundRect(new RectF(nx - 5 * dp, ny - t.getTextSize() * .92f, nx + nw + 7 * dp, ny + t.getTextSize() * .34f), 3 * dp, 3 * dp, p);
        t.setColor(ink);
        c.drawText(s, nx, ny, t);
        c.restore();

        // the cap's word
        Paint b = new Paint(Paint.ANTI_ALIAS_FLAG);
        b.setTypeface(Typeface.create("sans-serif-black", Typeface.ITALIC));
        b.setColor(0xFFF2F2F2);
        b.setTextAlign(Paint.Align.CENTER);
        b.setLetterSpacing(.05f);
        b.setTextSize(15 * dp);
        while (b.measureText("BALIGA") > cap * .84f && b.getTextSize() > 5 * dp) b.setTextSize(b.getTextSize() - .5f * dp);
        c.drawText("BALIGA", shell.left + cap / 2, shell.centerY() + b.getTextSize() * .35f, b);

        // the light across the plastic
        p.setColor(0xFF000000); p.setShader(new LinearGradient(shell.left, shell.top, shell.left + cw * .5f, shell.bottom, 0x38FFFFFF, 0x00FFFFFF, Shader.TileMode.CLAMP));
        Path sheen = new Path();
        sheen.moveTo(shell.left + cw * .1f, shell.top); sheen.lineTo(shell.left + cw * .46f, shell.top); sheen.lineTo(shell.left + cw * .3f, shell.bottom); sheen.lineTo(shell.left - cw * .04f, shell.bottom); sheen.close();
        c.drawPath(sheen, p);
        c.restore();
    }

    private static void reel(Canvas c, Paint p, float x, float y, float pack, float hub, float dp) {
        p.setColor(0xFF000000); p.setShader(new RadialGradient(x - pack * .16f, y - pack * .28f, pack * 1.2f, 0xFF38383E, 0xFF0D0D0F, Shader.TileMode.CLAMP));
        c.drawCircle(x, y, pack, p);
        p.setShader(null);
        p.setStyle(Paint.Style.STROKE);
        p.setStrokeWidth(Math.max(1f, .7f * dp));
        p.setColor(0x24FFFFFF);
        c.drawCircle(x, y, pack - dp, p);
        p.setColor(0x12FFFFFF);
        for (float r = hub + 3 * dp; r < pack - 2 * dp; r += 3 * dp) c.drawCircle(x, y, r, p);
        p.setStyle(Paint.Style.FILL);
        p.setColor(0xFF000000); p.setShader(new RadialGradient(x - hub * .24f, y - hub * .36f, hub * 1.3f, 0xFFF4F4F6, 0xFFB7B7BD, Shader.TileMode.CLAMP));
        c.drawCircle(x, y, hub, p);
        p.setShader(null);
        p.setColor(0xFF2A2A2C);
        float a = hub * .64f, t = hub * .11f;
        c.drawRect(x - a, y - t, x + a, y + t, p);
        c.drawRect(x - t, y - a, x + t, y + a, p);
    }
}
