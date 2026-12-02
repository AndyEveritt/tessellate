// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Screenshots and frame sequences of a headless session, for the docs'
// media (test/media, harness: test/harness/recorder.ts), through KWin's
// org.kde.KWin.ScreenShot2 interface called directly on one D-Bus
// connection: KWin renders the area and writes its pixels into a pipe we
// pass it, with no Spectacle to start per frame (KWIN-NOTES.md 169).
//
// Reads one command per line on stdin; areas are in global logical
// coordinates, as the probe reports them:
//
//   shot X Y W H CURSOR FILE   one frame of the area as a PPM file;
//                              answers "ok <hash> <width>x<height> format
//                              <QImage format KWin sent>"
//   record X Y W H CURSOR DIR  frames of the area, one after another, until
//                              the next line on stdin; prints
//                              "frame <ms> <hash>" for each (ms since
//                              recording started, taken as KWin answered)
//                              and writes each new picture, one unlike the
//                              frame before, as DIR/<hash>.ppm
//   stop                       ends a recording: answers "ok <frames>"
//
// CURSOR is 1 to draw the pointer into the frames. <hash> is the pixels'
// 64-bit FNV-1a, in hex: equal frames have equal hashes and one file.
// Anything going wrong answers "error <message>". Exits when stdin closes.

#include <gio/gio.h>
#include <gio/gunixfdlist.h>
#include <errno.h>
#include <inttypes.h>
#include <poll.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

static GDBusConnection *bus;

struct frame {
    int width, height;
    guint32 format;
    unsigned char *rgb; // width * height * 3
    uint64_t hash;
};

static void reply(const char *fmt, ...) G_GNUC_PRINTF(1, 2);
static void reply(const char *fmt, ...)
{
    va_list ap;
    va_start(ap, fmt);
    vprintf(fmt, ap);
    putchar('\n');
    fflush(stdout);
    va_end(ap);
}

static double now_ms(void)
{
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return ts.tv_sec * 1000.0 + ts.tv_nsec / 1e6;
}

static guint32 lookup_uint(GVariant *dict, const char *key)
{
    guint32 value = 0;
    g_variant_lookup(dict, key, "u", &value);
    return value;
}

// QImage formats KWin hands out: 4-6 are 0xAARRGGBB words (B, G, R, A bytes
// here), 16-18 are R, G, B, A bytes. Premultiplied alpha is opaque on screen.
static int channel_order(guint32 format, int *r, int *g, int *b)
{
    switch (format) {
    case 4: case 5: case 6:
        *r = 2; *g = 1; *b = 0;
        return 1;
    case 16: case 17: case 18:
        *r = 0; *g = 1; *b = 2;
        return 1;
    default:
        return 0;
    }
}

// Captures the area into f; returns NULL or an error message (to free).
static char *capture(int x, int y, int w, int h, int cursor, struct frame *f)
{
    int fds[2];
    if (pipe(fds) != 0) return g_strdup_printf("pipe: %s", strerror(errno));
    GUnixFDList *list = g_unix_fd_list_new_from_array(&fds[1], 1); // takes fds[1]
    GVariantBuilder options;
    g_variant_builder_init(&options, G_VARIANT_TYPE("a{sv}"));
    g_variant_builder_add(&options, "{sv}", "include-cursor", g_variant_new_boolean(cursor));
    g_variant_builder_add(&options, "{sv}", "native-resolution", g_variant_new_boolean(TRUE));
    GError *error = NULL;
    GVariant *result = g_dbus_connection_call_with_unix_fd_list_sync(
        bus, "org.kde.KWin", "/org/kde/KWin/ScreenShot2", "org.kde.KWin.ScreenShot2", "CaptureArea",
        g_variant_new("(iiuua{sv}h)", x, y, (guint32)w, (guint32)h, &options, 0),
        G_VARIANT_TYPE("(a{sv})"), G_DBUS_CALL_FLAGS_NONE, 10000, list, NULL, NULL, &error);
    g_object_unref(list);
    if (!result) {
        close(fds[0]);
        char *message = g_strdup(error->message);
        g_error_free(error);
        return message;
    }
    GVariant *info = g_variant_get_child_value(result, 0);
    const int width = (int)lookup_uint(info, "width");
    const int height = (int)lookup_uint(info, "height");
    const int stride = (int)lookup_uint(info, "stride");
    const guint32 format = lookup_uint(info, "format");
    g_variant_unref(info);
    g_variant_unref(result);
    int r, g, b;
    if (!channel_order(format, &r, &g, &b) || width <= 0 || height <= 0 || stride < width * 4) {
        close(fds[0]);
        return g_strdup_printf("unexpected image: %dx%d, stride %d, format %u", width, height, stride, format);
    }
    const size_t size = (size_t)stride * height;
    unsigned char *raw = g_malloc(size);
    size_t got = 0;
    while (got < size) {
        const ssize_t n = read(fds[0], raw + got, size - got);
        if (n > 0) got += (size_t)n;
        else if (n == 0 || errno != EINTR) break;
    }
    close(fds[0]);
    if (got < size) {
        g_free(raw);
        return g_strdup_printf("short image: %zu of %zu bytes", got, size);
    }
    f->width = width;
    f->height = height;
    f->format = format;
    f->rgb = g_realloc(f->rgb, (size_t)width * height * 3);
    uint64_t hash = 0xcbf29ce484222325ULL;
    for (int row = 0; row < height; row++) {
        const unsigned char *in = raw + (size_t)row * stride;
        unsigned char *out = f->rgb + (size_t)row * width * 3;
        for (int col = 0; col < width; col++, in += 4) {
            const unsigned char px[3] = {in[r], in[g], in[b]};
            for (int i = 0; i < 3; i++) {
                out[col * 3 + i] = px[i];
                hash = (hash ^ px[i]) * 0x100000001b3ULL;
            }
        }
    }
    f->hash = hash;
    g_free(raw);
    return NULL;
}

static char *write_ppm(const struct frame *f, const char *file)
{
    char *tmp = g_strdup_printf("%s.part", file);
    FILE *out = fopen(tmp, "wb");
    char *error = NULL;
    if (!out) {
        error = g_strdup_printf("%s: %s", tmp, strerror(errno));
    } else {
        fprintf(out, "P6\n%d %d\n255\n", f->width, f->height);
        const size_t size = (size_t)f->width * f->height * 3;
        const int ok = fwrite(f->rgb, 1, size, out) == size;
        if (fclose(out) != 0 || !ok || rename(tmp, file) != 0) error = g_strdup_printf("%s: %s", file, strerror(errno));
    }
    g_free(tmp);
    return error;
}

static int stdin_ready(void)
{
    struct pollfd p = {.fd = STDIN_FILENO, .events = POLLIN};
    return poll(&p, 1, 0) > 0;
}

static void record(int x, int y, int w, int h, int cursor, const char *dir)
{
    struct frame f = {0};
    uint64_t last = 0;
    int frames = 0;
    const double start = now_ms();
    char *error = NULL;
    while (!error && !stdin_ready()) {
        error = capture(x, y, w, h, cursor, &f);
        if (error) break;
        const double at = now_ms() - start;
        if (frames == 0 || f.hash != last) {
            char *file = g_strdup_printf("%s/%016" PRIx64 ".ppm", dir, f.hash);
            if (access(file, F_OK) != 0) error = write_ppm(&f, file);
            g_free(file);
        }
        last = f.hash;
        frames++;
        reply("frame %.1f %016" PRIx64, at, f.hash);
    }
    char line[64];
    // The line that ended it: "stop" (or stdin closed).
    if (!fgets(line, sizeof line, stdin)) exit(0);
    if (error) {
        reply("error %s", error);
        g_free(error);
    } else {
        reply("ok %d", frames);
    }
    g_free(f.rgb);
}

int main(void)
{
    GError *error = NULL;
    bus = g_bus_get_sync(G_BUS_TYPE_SESSION, NULL, &error);
    if (!bus) {
        fprintf(stderr, "screen-recorder: %s\n", error->message);
        return 1;
    }
    // Unbuffered, so a line waiting is seen by poll() rather than sitting in stdio's buffer.
    setvbuf(stdin, NULL, _IONBF, 0);
    char line[4096];
    while (fgets(line, sizeof line, stdin)) {
        line[strcspn(line, "\n")] = 0;
        int x, y, w, h, cursor, used = 0;
        if (sscanf(line, "shot %d %d %d %d %d %n", &x, &y, &w, &h, &cursor, &used) == 5 && used > 0) {
            struct frame f = {0};
            char *message = capture(x, y, w, h, cursor, &f);
            if (!message) message = write_ppm(&f, line + used);
            if (message) reply("error %s", message);
            else reply("ok %016" PRIx64 " %dx%d format %u", f.hash, f.width, f.height, f.format);
            g_free(message);
            g_free(f.rgb);
        } else if (sscanf(line, "record %d %d %d %d %d %n", &x, &y, &w, &h, &cursor, &used) == 5 && used > 0) {
            record(x, y, w, h, cursor, line + used);
        } else {
            reply("error unknown command: %s", line);
        }
    }
    return 0;
}
