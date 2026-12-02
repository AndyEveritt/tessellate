// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// The popup: tiling on this desktop, quick settings (gap, highlight,
// animations: kwinrc keys Tessellate applies at once), the tiling keys'
// actions, and Tessellate's shortcuts with their keys now. Every control
// takes keyboard focus in order (Tab), the shortcut list is one stop whose
// rows the arrow keys walk, and each control has an accessible name.
// Layouts mirror themselves right to left; colours are the theme's.

import QtQuick
import QtQuick.Layouts
import org.kde.plasma.plasmoid
import org.kde.plasma.components as PlasmaComponents
import org.kde.plasma.extras as PlasmaExtras
import org.kde.kirigami as Kirigami
import "../code/applet.mjs" as Logic

PlasmaExtras.Representation {
    id: full

    Layout.minimumWidth: Kirigami.Units.gridUnit * 18
    Layout.preferredWidth: Kirigami.Units.gridUnit * 24
    Layout.minimumHeight: Kirigami.Units.gridUnit * 20
    Layout.preferredHeight: Kirigami.Units.gridUnit * 30
    collapseMarginsHint: true

    /** Shows the settings as kwinrc has them: at first, and on every change, whoever made it (a control here keeps no binding once used). */
    function showSettings() {
        gapBox.value = root.settings.gap;
        highlightBox.currentIndex = highlightBox.choices.findIndex(c => c.value === root.settings.highlight);
        animationsBox.checked = root.settings.animations;
    }

    Component.onCompleted: showSettings()

    Connections {
        target: root
        function onSettingsChanged() {
            full.showSettings();
        }
        function onExpandedChanged(expanded) {
            if (expanded) {
                (root.running ? tileSwitch : configureButton).forceActiveFocus(Qt.TabFocusReason);
            }
        }
    }

    header: PlasmaExtras.PlasmoidHeading {
        RowLayout {
            anchors.fill: parent
            spacing: Kirigami.Units.smallSpacing

            PlasmaExtras.Heading {
                Layout.fillWidth: true
                level: 1
                text: i18n("Tiling")
            }

            PlasmaComponents.ToolButton {
                id: configureButton
                icon.name: "configure"
                text: i18n("Configure Tessellate…")
                display: PlasmaComponents.AbstractButton.IconOnly
                Accessible.name: text
                PlasmaComponents.ToolTip.text: text
                PlasmaComponents.ToolTip.visible: hovered || activeFocus
                PlasmaComponents.ToolTip.delay: Kirigami.Units.toolTipDelay
                onClicked: root.openSettingsPage()
                KeyNavigation.tab: root.running ? tileSwitch : gapBox
            }
        }
    }

    contentItem: ColumnLayout {
        spacing: Kirigami.Units.smallSpacing

        PlasmaExtras.PlaceholderMessage {
            Layout.fillWidth: true
            Layout.margins: Kirigami.Units.largeSpacing
            visible: !root.running
            iconName: "preferences-system-windows-script-test"
            text: i18n("Tessellate isn't running")
            explanation: i18n("Turn it on under System Settings, Window Management, KWin Scripts. The settings below apply when it starts.")
            helpfulAction: Kirigami.Action {
                icon.name: "configure"
                text: i18n("Open KWin Scripts…")
                onTriggered: root.openScriptsPage()
            }
        }

        PlasmaComponents.Switch {
            id: tileSwitch
            Layout.fillWidth: true
            Layout.leftMargin: Kirigami.Units.largeSpacing
            Layout.rightMargin: Kirigami.Units.largeSpacing
            visible: root.running
            text: i18n("Tile this desktop")
            checked: root.tiling === "on"
            enabled: root.tiling !== "unknown"
            Accessible.description: root.stateText
            onToggled: {
                root.toggleTiling();
                checked = Qt.binding(() => root.tiling === "on");
            }
        }

        PlasmaExtras.ListSectionHeader {
            Layout.fillWidth: true
            text: i18n("Quick settings")
        }

        GridLayout {
            Layout.fillWidth: true
            Layout.leftMargin: Kirigami.Units.largeSpacing
            Layout.rightMargin: Kirigami.Units.largeSpacing
            columns: 2
            columnSpacing: Kirigami.Units.largeSpacing
            rowSpacing: Kirigami.Units.smallSpacing

            PlasmaComponents.Label {
                Layout.alignment: Qt.AlignRight
                text: i18n("Gap:")
            }
            PlasmaComponents.SpinBox {
                id: gapBox
                from: root.settings.borderWidth + 2
                to: Logic.GAP_MAX
                editable: true
                textFromValue: (value, locale) => i18np("%1 px", "%1 px", value)
                valueFromText: (text, locale) => parseInt(text, 10)
                Accessible.name: i18n("Gap between windows, in pixels")
                onValueModified: root.setSetting("gap", value)
            }

            PlasmaComponents.Label {
                Layout.alignment: Qt.AlignRight
                text: i18n("Highlight:")
            }
            PlasmaComponents.ComboBox {
                id: highlightBox
                Layout.fillWidth: true
                // As wide as its widest choice, measured once: measuring the current one loops (Plasma's ComboBox).
                implicitContentWidthPolicy: PlasmaComponents.ComboBox.WidestTextWhenCompleted
                readonly property var choices: [
                    { text: i18n("Border around the active window"), value: "Border" },
                    { text: i18n("Dim the other windows"), value: "DimInactive" },
                    { text: i18n("Both"), value: "Both" },
                    { text: i18n("None"), value: "Off" },
                ]
                textRole: "text"
                valueRole: "value"
                model: choices
                Accessible.name: i18n("Highlight the active window")
                onActivated: root.setSetting("highlight", currentValue)
            }

            Item {
                implicitWidth: 1
            }
            PlasmaComponents.CheckBox {
                id: animationsBox
                Layout.fillWidth: true
                text: i18n("Animate layout changes")
                onToggled: root.setSetting("animations", checked)
            }
        }

        PlasmaExtras.ListSectionHeader {
            Layout.fillWidth: true
            text: i18n("Tiling keys")
        }

        PlasmaComponents.Label {
            Layout.fillWidth: true
            Layout.leftMargin: Kirigami.Units.largeSpacing
            Layout.rightMargin: Kirigami.Units.largeSpacing
            wrapMode: Text.Wrap
            text: i18n("Meta with the arrow keys focuses and moves windows when Tessellate has them. Apply asks first; Restore puts Plasma's back.")
        }

        Flow {
            Layout.fillWidth: true
            Layout.leftMargin: Kirigami.Units.largeSpacing
            Layout.rightMargin: Kirigami.Units.largeSpacing
            spacing: Kirigami.Units.smallSpacing

            PlasmaComponents.Button {
                id: applyKeys
                icon.name: "input-keyboard"
                text: i18n("Apply Tiling Keys…")
                enabled: root.running
                onClicked: root.invoke(Logic.ACTIONS.applyKeys)
            }
            PlasmaComponents.Button {
                id: restoreKeys
                icon.name: "edit-undo"
                text: i18n("Restore Plasma Shortcuts")
                enabled: root.running
                onClicked: root.invoke(Logic.ACTIONS.restoreKeys)
            }
        }

        PlasmaExtras.ListSectionHeader {
            Layout.fillWidth: true
            text: i18n("Shortcuts")
        }

        PlasmaComponents.ScrollView {
            Layout.fillWidth: true
            Layout.fillHeight: true
            Layout.minimumHeight: Kirigami.Units.gridUnit * 5

            ListView {
                id: shortcutList
                clip: true
                model: root.shortcuts
                activeFocusOnTab: true
                keyNavigationEnabled: true
                currentIndex: 0
                highlight: PlasmaExtras.Highlight {}
                highlightMoveDuration: 0
                Accessible.role: Accessible.List
                Accessible.name: i18n("Tessellate's shortcuts")

                delegate: Item {
                    id: row
                    required property var modelData
                    required property int index
                    readonly property string keysText: modelData.keys.length > 0 ? modelData.keys.join(", ") : i18nc("@info no shortcut key", "No key")
                    width: ListView.view.width
                    implicitHeight: rowLayout.implicitHeight + Kirigami.Units.smallSpacing * 2
                    Accessible.role: Accessible.ListItem
                    Accessible.name: i18nc("@info shortcut: keys", "%1: %2", modelData.text, keysText)

                    RowLayout {
                        id: rowLayout
                        anchors.fill: parent
                        anchors.leftMargin: Kirigami.Units.largeSpacing
                        anchors.rightMargin: Kirigami.Units.largeSpacing
                        spacing: Kirigami.Units.largeSpacing

                        PlasmaComponents.Label {
                            Layout.fillWidth: true
                            text: row.modelData.text
                            wrapMode: Text.Wrap
                        }
                        PlasmaComponents.Label {
                            text: row.keysText
                            opacity: row.modelData.keys.length > 0 ? 1 : 0.7
                        }
                    }
                }
            }
        }
    }
}
