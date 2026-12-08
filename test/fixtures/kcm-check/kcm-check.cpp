// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// Opens a KWin script's settings page exactly as System Settings → Window
// Management → KWin Scripts → Configure does (KWin's kcms/scripts/module.cpp:
// a KCMultiDialog with kcm_kwin4_genericscripted and the arguments
// {pluginId, "KWin/Script"}), with no screen (QT_QPA_PLATFORM=offscreen),
// for integration tests (test/harness/kcm.ts):
//
//   kcm-check PLUGIN_ID [KEY=VALUE ...]
//
// prints one JSON line describing the page as it loaded: whether the
// script's own form (the root widget of its contents/ui/config.ui) is there,
// the texts of the page's labels (where the KCM reports a missing or broken
// file), and each kcfg_<key> widget's class, value, and whether it is
// enabled and visible (a stacked widget's other pages aren't). With KEY=VALUE
// arguments it then sets each kcfg_<KEY> widget as a user would (a combo
// box: VALUE is the index; a check box: true or false; a plain text edit:
// \n for a new line) and presses the dialog's Apply button, then prints a
// second line, the widgets' values after Apply.

#include <KCMultiDialog>
#include <KPluginMetaData>

#include <QAbstractButton>
#include <QApplication>
#include <QCheckBox>
#include <QComboBox>
#include <QDialogButtonBox>
#include <QJsonArray>
#include <QJsonDocument>
#include <QJsonObject>
#include <QLabel>
#include <QLineEdit>
#include <QPlainTextEdit>
#include <QPushButton>
#include <QSpinBox>
#include <QTimer>

#include <cstdio>

static QJsonValue valueOf(QWidget *w)
{
    if (auto *c = qobject_cast<QComboBox *>(w)) {
        return c->currentIndex();
    }
    if (auto *c = qobject_cast<QCheckBox *>(w)) {
        return c->isChecked();
    }
    if (auto *s = qobject_cast<QSpinBox *>(w)) {
        return s->value();
    }
    if (auto *t = qobject_cast<QPlainTextEdit *>(w)) {
        return t->toPlainText();
    }
    if (auto *l = qobject_cast<QLineEdit *>(w)) {
        return l->text();
    }
    return QJsonValue();
}

static bool setValue(QWidget *w, const QString &value)
{
    bool ok = true;
    if (auto *c = qobject_cast<QComboBox *>(w)) {
        const int index = value.toInt(&ok);
        ok = ok && index >= 0 && index < c->count();
        if (ok) {
            // As a user's choice: KConfigDialogManager watches activated, which setCurrentIndex doesn't emit.
            c->setCurrentIndex(index);
            Q_EMIT c->activated(index);
        }
    } else if (auto *c = qobject_cast<QCheckBox *>(w)) {
        c->setChecked(value == QLatin1String("true"));
    } else if (auto *s = qobject_cast<QSpinBox *>(w)) {
        s->setValue(value.toInt(&ok));
    } else if (auto *t = qobject_cast<QPlainTextEdit *>(w)) {
        t->setPlainText(QString(value).replace(QLatin1String("\\n"), QLatin1String("\n")));
    } else if (auto *l = qobject_cast<QLineEdit *>(w)) {
        l->setText(value);
    } else {
        ok = false;
    }
    return ok;
}

static void print(const QJsonObject &o)
{
    std::fputs(QJsonDocument(o).toJson(QJsonDocument::Compact).constData(), stdout);
    std::fputc('\n', stdout);
    std::fflush(stdout);
}

static QJsonObject describe(QWidget *page, const QString &form)
{
    QJsonObject widgets;
    QJsonArray labels;
    const auto children = page->findChildren<QWidget *>();
    for (QWidget *w : children) {
        if (w->objectName().startsWith(QLatin1String("kcfg_"))) {
            widgets.insert(w->objectName().mid(5),
                           QJsonObject{{QStringLiteral("class"), QString::fromLatin1(w->metaObject()->className())},
                                       {QStringLiteral("value"), valueOf(w)},
                                       {QStringLiteral("enabled"), w->isEnabled()},
                                       {QStringLiteral("visible"), w->isVisible()}});
        } else if (auto *l = qobject_cast<QLabel *>(w)) {
            labels.append(l->text());
        }
    }
    return QJsonObject{{QStringLiteral("form"), page->findChild<QWidget *>(form) != nullptr}, {QStringLiteral("labels"), labels}, {QStringLiteral("widgets"), widgets}};
}

int main(int argc, char **argv)
{
    QApplication app(argc, argv);
    const QStringList args = app.arguments().mid(1);
    if (args.isEmpty()) {
        std::fputs("usage: kcm-check PLUGIN_ID [KEY=VALUE ...]\n", stderr);
        return 2;
    }
    const QString pluginId = args.first();
    const KPluginMetaData kcm = KPluginMetaData::findPluginById(QStringLiteral("kwin/effects/configs"), QStringLiteral("kcm_kwin4_genericscripted"));
    if (!kcm.isValid()) {
        std::fputs("kcm_kwin4_genericscripted not found\n", stderr);
        return 1;
    }
    KCMultiDialog dialog;
    dialog.addModule(kcm, QVariantList{pluginId, QStringLiteral("KWin/Script")});
    dialog.show();
    // The script's form: config.ui's root widget, named by its <class>.
    const QString form = QStringLiteral("TessellateConfig");
    print(describe(&dialog, form));
    if (args.size() == 1) {
        return 0;
    }
    for (const QString &arg : args.mid(1)) {
        const qsizetype eq = arg.indexOf(QLatin1Char('='));
        QWidget *w = eq > 0 ? dialog.findChild<QWidget *>(QLatin1String("kcfg_") + arg.left(eq)) : nullptr;
        if (!w || !setValue(w, arg.mid(eq + 1))) {
            std::fprintf(stderr, "can't set %s\n", qPrintable(arg));
            return 1;
        }
    }
    auto *buttons = dialog.findChild<QDialogButtonBox *>();
    QPushButton *apply = buttons ? buttons->button(QDialogButtonBox::Apply) : nullptr;
    if (!apply || !apply->isEnabled()) {
        std::fputs("no enabled Apply button: did any value change?\n", stderr);
        return 1;
    }
    apply->click();
    // Let anything Apply posts (D-Bus messages, KConfig's change notification) leave before exiting.
    QTimer::singleShot(200, &app, &QCoreApplication::quit);
    app.exec();
    print(describe(&dialog, form));
    return 0;
}
