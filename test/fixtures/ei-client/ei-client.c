// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Emulated input for integration tests, through KWin's EIS plugin.
//
// Calls org.kde.KWin.EIS.RemoteDesktop.connectToEIS on $DBUS_SESSION_BUS_ADDRESS
// and keeps that D-Bus connection open: KWin drops the EIS context when the
// caller leaves the bus. Then reads one command per line on stdin:
//
//   move X Y      absolute pointer motion, global logical coordinates
//   button CODE 1|0  press/release an evdev button (BTN_LEFT = 272)
//   key CODE 1|0     press/release an evdev key (KEY_A = 30)
//   scroll DX DY     discrete wheel scroll, 120 per notch (positive DY = down)
//
// and answers each with one line on stdout, in order: "ok" once KWin has
// processed it (an ei ping/pong round trip: KWin replies only after handling
// every earlier event), or "error <message>". Prints "ready" first, once the
// devices can emulate. Exits when stdin closes. Harness: test/harness/input.ts.

#include <gio/gio.h>
#include <gio/gunixfdlist.h>
#include <libei.h>
#include <errno.h>
#include <poll.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

// Capability bits of connectToEIS (KWin's EisBackend: keyboard 1, pointer 2, touch 4).
#define KWIN_EIS_KEYBOARD 1
#define KWIN_EIS_POINTER 2

static struct ei *ei;
static struct ei_device *pointer;  // absolute pointer with buttons
static struct ei_device *keyboard;
static int pointer_resumed, keyboard_resumed;
static uint32_t sequence;
static int ready_printed;

static void fail(const char *fmt, ...)
{
    va_list ap;
    va_start(ap, fmt);
    fputs("ei-client: ", stderr);
    vfprintf(stderr, fmt, ap);
    fputc('\n', stderr);
    va_end(ap);
    exit(1);
}

static void reply(const char *fmt, ...)
{
    va_list ap;
    va_start(ap, fmt);
    vprintf(fmt, ap);
    putchar('\n');
    fflush(stdout);
    va_end(ap);
}

static int connect_to_kwin(GDBusConnection **bus)
{
    GError *error = NULL;
    *bus = g_bus_get_sync(G_BUS_TYPE_SESSION, NULL, &error);
    if (!*bus) fail("cannot connect to the session bus: %s", error->message);

    GUnixFDList *fds = NULL;
    GVariant *result = g_dbus_connection_call_with_unix_fd_list_sync(
        *bus, "org.kde.KWin", "/org/kde/KWin/EIS/RemoteDesktop",
        "org.kde.KWin.EIS.RemoteDesktop", "connectToEIS",
        g_variant_new("(i)", KWIN_EIS_KEYBOARD | KWIN_EIS_POINTER),
        G_VARIANT_TYPE("(hi)"), G_DBUS_CALL_FLAGS_NONE, 10000, NULL, &fds, NULL, &error);
    if (!result) fail("connectToEIS failed: %s", error->message);

    gint32 handle, cookie;
    g_variant_get(result, "(hi)", &handle, &cookie);
    int fd = g_unix_fd_list_get(fds, handle, &error);
    if (fd < 0) fail("no fd in the connectToEIS reply: %s", error->message);
    g_variant_unref(result);
    g_object_unref(fds);
    return fd;
}

static void set_device(struct ei_device **slot, struct ei_device *device)
{
    if (*slot) ei_device_unref(*slot);
    *slot = device ? ei_device_ref(device) : NULL;
}

static void handle_ei_events(void)
{
    ei_dispatch(ei);
    struct ei_event *event;
    while ((event = ei_get_event(ei))) {
        struct ei_device *device = ei_event_get_device(event);
        switch (ei_event_get_type(event)) {
        case EI_EVENT_DISCONNECT:
            fail("KWin disconnected the EIS client");
            break;
        case EI_EVENT_SEAT_ADDED:
            ei_seat_bind_capabilities(ei_event_get_seat(event),
                                      EI_DEVICE_CAP_POINTER_ABSOLUTE, EI_DEVICE_CAP_BUTTON, EI_DEVICE_CAP_SCROLL,
                                      EI_DEVICE_CAP_KEYBOARD, NULL);
            break;
        case EI_EVENT_DEVICE_ADDED:
            // KWin replaces the pointer device when outputs change.
            if (ei_device_has_capability(device, EI_DEVICE_CAP_POINTER_ABSOLUTE))
                set_device(&pointer, device);
            else if (ei_device_has_capability(device, EI_DEVICE_CAP_KEYBOARD))
                set_device(&keyboard, device);
            break;
        case EI_EVENT_DEVICE_REMOVED:
        case EI_EVENT_DEVICE_PAUSED: {
            const int removed = ei_event_get_type(event) == EI_EVENT_DEVICE_REMOVED;
            if (device == pointer) {
                pointer_resumed = 0;
                if (removed) set_device(&pointer, NULL);
            }
            if (device == keyboard) {
                keyboard_resumed = 0;
                if (removed) set_device(&keyboard, NULL);
            }
            break;
        }
        case EI_EVENT_DEVICE_RESUMED:
            ei_device_start_emulating(device, ++sequence);
            pointer_resumed |= device == pointer;
            keyboard_resumed |= device == keyboard;
            if (!ready_printed && pointer_resumed && keyboard_resumed) {
                ready_printed = 1;
                reply("ready");
            }
            break;
        case EI_EVENT_PONG: {
            struct ei_ping *ping = ei_event_pong_get_ping(event);
            char *error = ei_ping_get_user_data(ping);
            if (error) reply("error %s", error); else reply("ok");
            g_free(error);
            ei_ping_unref(ping);
            break;
        }
        default:
            break;
        }
        ei_event_unref(event);
    }
}

/** Sends the command's events; returns an error message or NULL. */
static const char *send_command(const char *line)
{
    char op[16];
    double x, y;
    unsigned code;
    int press, dx, dy;
    struct ei_device *device;

    if (sscanf(line, "move %lf %lf", &x, &y) == 2) {
        device = pointer;
        if (!pointer_resumed) return "pointer not available";
        // libei silently drops positions outside every region (output).
        if (!ei_device_get_region_at(device, x, y)) return "position is outside every output";
        ei_device_pointer_motion_absolute(device, x, y);
    } else if (sscanf(line, "%15s %u %d", op, &code, &press) == 3 && strcmp(op, "button") == 0) {
        device = pointer;
        if (!pointer_resumed) return "pointer not available";
        ei_device_button_button(device, code, press != 0);
    } else if (sscanf(line, "%15s %u %d", op, &code, &press) == 3 && strcmp(op, "key") == 0) {
        device = keyboard;
        if (!keyboard_resumed) return "keyboard not available";
        ei_device_keyboard_key(device, code, press != 0);
    } else if (sscanf(line, "scroll %d %d", &dx, &dy) == 2) {
        device = pointer;
        if (!pointer_resumed) return "pointer not available";
        ei_device_scroll_discrete(device, dx, dy);
    } else {
        return "unknown command";
    }
    ei_device_frame(device, ei_now(ei));
    return NULL;
}

/**
 * Runs one command, then pings. Errors ride on the ping too, so every reply
 * comes back in command order.
 */
static void run_command(const char *line)
{
    const char *error = send_command(line);
    struct ei_ping *ping = ei_new_ping(ei);
    if (error) ei_ping_set_user_data(ping, g_strdup_printf("%s: %s", error, line));
    ei_ping(ping); // keeps the ping referenced until its pong arrives
}

int main(void)
{
    GDBusConnection *bus;
    int fd = connect_to_kwin(&bus);

    ei = ei_new_sender(NULL);
    ei_configure_name(ei, "tessellate-test-input");
    if (ei_setup_backend_fd(ei, fd) < 0) fail("ei_setup_backend_fd failed");

    char buf[4096];
    size_t len = 0;
    for (;;) {
        struct pollfd fds[2] = {
            { .fd = ei_get_fd(ei), .events = POLLIN },
            // Only take commands once the devices exist.
            { .fd = ready_printed ? STDIN_FILENO : -1, .events = POLLIN },
        };
        if (poll(fds, 2, -1) < 0) {
            if (errno == EINTR) continue;
            fail("poll: %s", strerror(errno));
        }
        if (fds[0].revents) handle_ei_events();
        if (!fds[1].revents) continue;

        ssize_t n = read(STDIN_FILENO, buf + len, sizeof(buf) - 1 - len);
        if (n <= 0) break; // stdin closed: the harness is done with us
        len += (size_t)n;
        buf[len] = '\0';
        char *start = buf, *nl;
        while ((nl = strchr(start, '\n'))) {
            *nl = '\0';
            run_command(start);
            start = nl + 1;
        }
        len = strlen(start);
        memmove(buf, start, len);
        if (len == sizeof(buf) - 1) fail("command line too long");
    }

    set_device(&pointer, NULL);
    set_device(&keyboard, NULL);
    ei_unref(ei);
    g_object_unref(bus);
    return 0;
}
