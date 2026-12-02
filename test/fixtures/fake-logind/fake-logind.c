// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// A stand-in for systemd-logind, as much of it as KWin's screen locker
// (kscreenlocker's LogindIntegration) uses: it owns org.freedesktop.login1
// on the bus in DBUS_SESSION_BUS_ADDRESS, which the test session also gives
// KWin as its system bus (test/harness/logind.ts). The session object it
// hands out sends Lock and Unlock, and the manager PrepareForSleep, when a
// line on stdin asks: "lock", "unlock", "sleep", "wake" (as `loginctl
// lock-session`, `loginctl unlock-session` and a suspend and resume would).
// It prints "ready" once it owns the name, and "ok <command>" after each
// signal. Inhibit is refused, as a logind without sleep would.

#include <gio/gio.h>
#include <stdio.h>
#include <string.h>

static const char *MANAGER_PATH = "/org/freedesktop/login1";
static const char *SESSION_PATH = "/org/freedesktop/login1/session/tessellate";

static const char *INTROSPECTION =
    "<node>"
    "  <interface name='org.freedesktop.login1.Manager'>"
    "    <method name='GetSession'><arg type='s' direction='in'/><arg type='o' direction='out'/></method>"
    "    <method name='GetSessionByPID'><arg type='u' direction='in'/><arg type='o' direction='out'/></method>"
    "    <method name='Inhibit'><arg type='s' direction='in'/><arg type='s' direction='in'/><arg type='s' direction='in'/>"
    "      <arg type='s' direction='in'/><arg type='h' direction='out'/></method>"
    "    <signal name='PrepareForSleep'><arg type='b'/></signal>"
    "  </interface>"
    "  <interface name='org.freedesktop.login1.Session'>"
    "    <method name='SetLockedHint'><arg type='b' direction='in'/></method>"
    "    <property name='LockedHint' type='b' access='read'/>"
    "    <property name='Active' type='b' access='read'/>"
    "    <signal name='Lock'/>"
    "    <signal name='Unlock'/>"
    "  </interface>"
    "</node>";

static GDBusConnection *bus;
static gboolean locked_hint;

static void method_call(GDBusConnection *connection, const char *sender, const char *path, const char *iface,
                        const char *method, GVariant *params, GDBusMethodInvocation *invocation, gpointer data) {
    (void)connection; (void)sender; (void)path; (void)iface; (void)data;
    if (strcmp(method, "GetSession") == 0 || strcmp(method, "GetSessionByPID") == 0) {
        g_dbus_method_invocation_return_value(invocation, g_variant_new("(o)", SESSION_PATH));
    } else if (strcmp(method, "SetLockedHint") == 0) {
        g_variant_get(params, "(b)", &locked_hint);
        g_dbus_method_invocation_return_value(invocation, NULL);
    } else {
        g_dbus_method_invocation_return_dbus_error(invocation, "org.freedesktop.DBus.Error.NotSupported", "not in a test session");
    }
}

static GVariant *get_property(GDBusConnection *connection, const char *sender, const char *path, const char *iface,
                              const char *name, GError **error, gpointer data) {
    (void)connection; (void)sender; (void)path; (void)iface; (void)error; (void)data;
    if (strcmp(name, "LockedHint") == 0) return g_variant_new_boolean(locked_hint);
    return g_variant_new_boolean(TRUE);
}

static const GDBusInterfaceVTable VTABLE = { method_call, get_property, NULL, { 0 } };

static gboolean emit(const char *path, const char *iface, const char *signal, GVariant *args) {
    GError *error = NULL;
    if (!g_dbus_connection_emit_signal(bus, NULL, path, iface, signal, args, &error)) {
        fprintf(stderr, "fake-logind: %s: %s\n", signal, error->message);
        g_error_free(error);
        return FALSE;
    }
    return g_dbus_connection_flush_sync(bus, NULL, NULL);
}

static gboolean on_stdin(GIOChannel *channel, GIOCondition condition, gpointer data) {
    (void)condition;
    GMainLoop *loop = data;
    char *line = NULL;
    if (g_io_channel_read_line(channel, &line, NULL, NULL, NULL) != G_IO_STATUS_NORMAL) {
        g_main_loop_quit(loop);
        return FALSE;
    }
    g_strstrip(line);
    gboolean ok;
    if (strcmp(line, "lock") == 0) ok = emit(SESSION_PATH, "org.freedesktop.login1.Session", "Lock", NULL);
    else if (strcmp(line, "unlock") == 0) ok = emit(SESSION_PATH, "org.freedesktop.login1.Session", "Unlock", NULL);
    else if (strcmp(line, "sleep") == 0) ok = emit(MANAGER_PATH, "org.freedesktop.login1.Manager", "PrepareForSleep", g_variant_new("(b)", TRUE));
    else if (strcmp(line, "wake") == 0) ok = emit(MANAGER_PATH, "org.freedesktop.login1.Manager", "PrepareForSleep", g_variant_new("(b)", FALSE));
    else ok = FALSE;
    printf("%s %s\n", ok ? "ok" : "failed", line);
    fflush(stdout);
    g_free(line);
    return TRUE;
}

static void name_acquired(GDBusConnection *connection, const char *name, gpointer data) {
    (void)connection; (void)name; (void)data;
    printf("ready\n");
    fflush(stdout);
}

static void name_lost(GDBusConnection *connection, const char *name, gpointer data) {
    (void)connection;
    fprintf(stderr, "fake-logind: could not own %s\n", name);
    g_main_loop_quit(data);
}

int main(void) {
    GError *error = NULL;
    bus = g_bus_get_sync(G_BUS_TYPE_SESSION, NULL, &error);
    if (!bus) {
        fprintf(stderr, "fake-logind: %s\n", error->message);
        return 1;
    }
    GDBusNodeInfo *info = g_dbus_node_info_new_for_xml(INTROSPECTION, &error);
    if (!info) {
        fprintf(stderr, "fake-logind: %s\n", error->message);
        return 1;
    }
    GMainLoop *loop = g_main_loop_new(NULL, FALSE);
    g_dbus_connection_register_object(bus, MANAGER_PATH, info->interfaces[0], &VTABLE, NULL, NULL, NULL);
    g_dbus_connection_register_object(bus, SESSION_PATH, info->interfaces[1], &VTABLE, NULL, NULL, NULL);
    g_bus_own_name_on_connection(bus, "org.freedesktop.login1", G_BUS_NAME_OWNER_FLAGS_NONE, name_acquired, name_lost, loop, NULL);
    GIOChannel *in = g_io_channel_unix_new(0);
    g_io_add_watch(in, G_IO_IN | G_IO_HUP, on_stdin, loop);
    g_main_loop_run(loop);
    return 0;
}
