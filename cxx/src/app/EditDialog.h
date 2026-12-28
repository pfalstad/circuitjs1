/*
    Copyright (C) Paul Falstad and Iain Sharp

    This file is part of CircuitJS1.

    CircuitJS1 is free software: you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 2 of the License, or
    (at your option) any later version.

    CircuitJS1 is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU General Public License for more details.

    You should have received a copy of the GNU General Public License
    along with CircuitJS1.  If not, see <http://www.gnu.org/licenses/>.
*/

#pragma once

#include <optional>
#include <vector>

#include "Dialog.h"
#include "core/EditInfo.h"

class CirSim;
class CircuitElm;
class QGridLayout;
class QHBoxLayout;
class QLabel;
class QToolButton;
class QVBoxLayout;
class QWidget;

// the property editor for an element or model (EditDialog.ts).  Element editors are
// non-modal: they stay up while you work on the circuit, and clicking another element
// retargets them.  Editors for models and Other Options are modal.
class EditDialog : public Dialog {
public:
    EditDialog(Editable *ce, CirSim *f);

    Editable *elm;
    // editing an element inside a subcircuit instance: only state fields (EditInfo.isState)
    // are shown, since only state is saved per instance; other edits would be lost on reload
    bool stateOnly;

    // reapply the fields (returns false and shows an error if a value is invalid)
    bool apply();
    void resetDialog();
    void closeDialog();

    static constexpr double E12[] = {1.0, 1.2, 1.5, 1.8, 2.2, 2.7, 3.3, 3.9, 4.7, 5.6, 6.8, 8.2};
    // step to the next/previous value (in direction dir) in the E12 preferred-value series
    static double stepE12(double value, int dir);
    static bool hasStateFields(Editable *elm);
    static std::string unitStringVal(const EditInfo *ei, double v);
    // parse "2k2", "10u", "1meg", "5rms", ...; throws on bad input
    static double parseUnits(std::string s);

protected:
    void keyPressEvent(QKeyEvent *e) override;
    void closeEvent(QCloseEvent *e) override;
    bool eventFilter(QObject *obj, QEvent *e) override;
    void themeChanged() override;

private:
    struct Field {
        EditInfo ei;
        QWidget *widget = nullptr;  // the input widget (line edit, checkbox, combo, ...)
    };

    void buildDialog();
    void clearDialog();
    QVBoxLayout *addColumn();
    QWidget *makeValueStepperRow(int idx);
    void stepValue(int idx, int dir);
    // copy the widget's current state into the field's EditInfo
    void syncFromWidget(Field &f);
    std::string unitString(const EditInfo &ei);
    double parseUnitsEi(Field &f);
    void itemStateChanged(int idx);
    // The editor pops up whenever an element is created or clicked, with its first text field
    // (if any) focused, so you can place a resistor, type 10k and press Enter.  If the first key
    // pressed before the editor has been touched can't start a number, the user is moving on:
    // close the editor and handle the key as the main window would (tool shortcuts, Delete,
    // Ctrl-C and so on).
    bool shouldPassKeyThrough(QKeyEvent *e);
    void installKeyFilter();
    // buttons to rotate, mirror or delete the element, beside the title
    QWidget *buildActions(CircuitElm *ce);
    void updateActionIcons();
    // show the current state of the checkboxes and choices, which mirroring or rotating may have
    // changed (a MOSFET's Swap D/S, say), leaving alone any text that hasn't been applied yet
    void refreshChoices();

    CirSim *cframe;
    std::vector<Field> fields;
    QLabel *errorLabel;
    std::vector<std::pair<QToolButton *, int>> actionButtons;  // with their icon font glyphs (0 = trash)
    QHBoxLayout *colsRow;
    QWidget *colsHolder = nullptr;
    QVBoxLayout *activeCol = nullptr;
    int activeColCount = 0;
    QWidget *firstInput = nullptr;
    bool firstInputNumeric = false;
    bool untouched = true;  // no key pressed or mouse clicked in it yet
    bool closeOnEnter = true;
    bool building = false;
};
