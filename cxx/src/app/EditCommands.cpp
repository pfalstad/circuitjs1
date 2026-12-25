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

// Edit menu commands: cut/copy/paste, select all, mirror and rotate
// (CommandManager.ts and MouseManager.enableDisableMenuItems() in the TS version)

#include <QAction>
#include <QCheckBox>
#include <QDialog>
#include <QDialogButtonBox>
#include <QFormLayout>
#include <QLabel>
#include <QLineEdit>
#include <QPushButton>
#include <QRegularExpression>
#include <QVBoxLayout>
#include <cctype>
#include <algorithm>
#include <optional>

#include "CirSim.h"
#include "core/CircuitElm.h"
#include "core/CircuitXMLSerializer.h"
#include "core/CustomLogicModel.h"
#include "core/DiodeModel.h"
#include "core/ModelTypes.h"
#include "core/MosfetModel.h"
#include "core/RelayModel.h"
#include "core/Storage.h"
#include "core/SubcircuitModel.h"
#include "core/TransistorModel.h"
#include "core/XmlDoc.h"
#include "core/Locale.h"
#include "elements/LabeledNodeElm.h"

CircuitElm *CirSim::keyMenuElm() {
    // if the mouse is hovering over an element when a shortcut key is pressed, operate on
    // that element.  (When a command comes from the menu bar, the mouse has left the canvas.)
    return mouse.mouseCursorX >= 0 ? mouse.getMouseElm() : nullptr;
}

void CirSim::setMenuSelection(CircuitElm *menuElm) {
    if (menuElm != nullptr) {
        if (menuElm->selected)
            return;
        mouse.clearSelection();
        menuElm->setSelected(true);
    }
}

// (the selected elements being displayed: a subcircuit's, if viewing one)
int CirSim::countSelected() {
    int count = 0;
    for (CircuitElm *ce : *uiElmList)
        if (ce->isSelected())
            count++;
    return count;
}

CirSim::FlipInfo CirSim::prepareFlip(CircuitElm *menuElm) {
    pushUndo();
    setMenuSelection(menuElm);
    int minx = 30000, maxx = -30000;
    int miny = 30000, maxy = -30000;
    int count = countSelected();
    for (CircuitElm *ce : elmList) {
        if (ce->isSelected() || count == 0) {
            minx = std::min(ce->x, std::min(ce->x2, minx));
            maxx = std::max(ce->x, std::max(ce->x2, maxx));
            miny = std::min(ce->y, std::min(ce->y2, miny));
            maxy = std::max(ce->y, std::max(ce->y2, maxy));
        }
    }
    return {(minx + maxx) / 2, (miny + maxy) / 2, count};
}

// mirror horizontally (flip left-right)
void CirSim::mirrorX(CircuitElm *menuElm) {
    FlipInfo fi = prepareFlip(menuElm);
    int center2 = fi.cx * 2;
    for (CircuitElm *ce : elmList)
        if (ce->isSelected() || fi.count == 0)
            ce->flipX(center2, fi.count);
    needAnalyze();
}

// mirror vertically (flip top-bottom)
void CirSim::mirrorY(CircuitElm *menuElm) {
    FlipInfo fi = prepareFlip(menuElm);
    int center2 = fi.cy * 2;
    for (CircuitElm *ce : elmList)
        if (ce->isSelected() || fi.count == 0)
            ce->flipY(center2, fi.count);
    needAnalyze();
}

// rotate 90 degrees counterclockwise: a diagonal flip followed by a vertical flip cancels
// out the mirroring and leaves a pure rotation
void CirSim::rotateCCW(CircuitElm *menuElm) {
    FlipInfo fi = prepareFlip(menuElm);
    int center2 = fi.cy * 2;
    int xmy = snapGrid(fi.cx - fi.cy);
    for (CircuitElm *ce : elmList) {
        if (ce->isSelected() || fi.count == 0) {
            ce->flipXY(xmy, fi.count);
            ce->flipY(center2, fi.count);
        }
    }
    needAnalyze();
}

// rotate 90 degrees clockwise: same two flips as rotateCCW(), in the opposite order,
// giving the opposite rotation direction
void CirSim::rotateCW(CircuitElm *menuElm) {
    FlipInfo fi = prepareFlip(menuElm);
    int center2 = fi.cy * 2;
    int xmy = snapGrid(fi.cx - fi.cy);
    for (CircuitElm *ce : elmList) {
        if (ce->isSelected() || fi.count == 0) {
            ce->flipY(center2, fi.count);
            ce->flipXY(xmy, fi.count);
        }
    }
    needAnalyze();
}

void CirSim::doCut(CircuitElm *menuElm) {
    pushUndo();
    setMenuSelection(menuElm);
    clipboard = copyOfSelectedElms();
    writeClipboardToStorage();
    doDelete();
    enablePaste();
}

void CirSim::writeClipboardToStorage() {
    if (Storage::localStorage)
        Storage::localStorage->setItem("circuitClipboard", clipboard);
}

void CirSim::readClipboardFromStorage() {
    std::optional<std::string> s;
    if (Storage::localStorage)
        s = Storage::localStorage->getItem("circuitClipboard");
    clipboard = s.value_or("");
}

std::string CirSim::copyOfSelectedElms() {
    XmlElement root("cir");

    ModelRegistryBase::clearAllDumpedFlags();

    // the elements being displayed (a subcircuit's, if viewing one)
    std::vector<CircuitElm *> &list = *uiElmList;
    for (int i = (int) list.size() - 1; i >= 0; i--) {
        CircuitElm *ce = list[i];
        if (ce->isSelected() && !ce->isScopeElm()) {
            // only the models the copied elements use
            ce->dumpModelXml(&root);
            // dumpXml() may add a model to the root first, so append the element afterwards
            auto elem = std::make_unique<XmlElement>(ce->getXmlDumpType());
            ce->dumpXml(&root, elem.get());
            ce->dumpXmlState(&root, elem.get());
            root.appendChild(std::move(elem));
        }
    }
    return CircuitXMLSerializer::prettyPrint(&root);
}

void CirSim::doCopy(CircuitElm *menuElm) {
    bool clearSel = (menuElm != nullptr && !menuElm->selected);
    setMenuSelection(menuElm);
    clipboard = copyOfSelectedElms();
    if (clearSel)
        mouse.clearSelection();
    writeClipboardToStorage();
    enablePaste();
}

void CirSim::enablePaste() {
    if (clipboard.empty())
        readClipboardFromStorage();
    if (pasteItem)
        pasteItem->setEnabled(!clipboard.empty());
}

void CirSim::doDuplicate(CircuitElm *menuElm) {
    setMenuSelection(menuElm);
    std::string s = copyOfSelectedElms();
    doPaste(&s);
}

void CirSim::doPaste(const std::string *dump) {
    pushUndo();
    mouse.clearSelection();

    // get old bounding box
    std::optional<Rectangle> oldbb;
    for (CircuitElm *ce : elmList) {
        const Rectangle &bb = ce->getBoundingBox();
        oldbb = oldbb ? oldbb->unite(bb) : bb;
    }

    // add new items
    int oldsz = (int) elmList.size();
    int flags = CircuitLoader::RC_RETAIN;

    // don't recenter circuit if we're going to paste in place because that will change the transform
    // in fact, don't ever recenter circuit, unless old circuit was empty
    if (oldsz > 0)
        flags |= CircuitLoader::RC_NO_CENTER;

    if (dump == nullptr) {
        readClipboardFromStorage();
        dump = &clipboard;
    }
    // pasted models with the names of existing ones: ask whether to replace them
    ResolvedPaste pasted = resolvePastedModels(this, *dump);
    loader->readCircuit(pasted.text, flags);
    for (const std::string &name : finishPastedModels(this, pasted.replaced))
        refreshModels(name);
    if ((flags & CircuitLoader::RC_NO_CENTER) == 0)
        needCenter = true;

    // select new items and get their bounding box
    std::optional<Rectangle> newbb;
    for (int i = oldsz; i != (int) elmList.size(); i++) {
        CircuitElm *ce = elmList[i];
        ce->setPoints();
        ce->setSelected(true);
        const Rectangle &bb = ce->getBoundingBox();
        newbb = newbb ? newbb->unite(bb) : bb;
    }

    if (oldbb && newbb) {
        // find a place on the edge for new items
        int dx = 0, dy = 0;
        double spacew = circuitArea.width - oldbb->width - newbb->width;
        double spaceh = circuitArea.height - oldbb->height - newbb->height;

        if (!oldbb->intersects(*newbb)) {
            // old coordinates may be really far away so move them to same origin as current circuit
            dx = snapGrid((int) (oldbb->x - newbb->x));
            dy = snapGrid((int) (oldbb->y - newbb->y));
        }

        if (spacew > spaceh)
            dx = snapGrid((int) (oldbb->x + oldbb->width - newbb->x + gridSize));
        else
            dy = snapGrid((int) (oldbb->y + oldbb->height - newbb->y + gridSize));

        // move new items near the mouse if possible
        if (mouse.mouseCursorX > 0 && circuitArea.contains(mouse.mouseCursorX, mouse.mouseCursorY)) {
            int gx = mouse.inverseTransformX(mouse.mouseCursorX);
            int gy = mouse.inverseTransformY(mouse.mouseCursorY);
            int mdx = snapGrid((int) (gx - (newbb->x + newbb->width / 2)));
            int mdy = snapGrid((int) (gy - (newbb->y + newbb->height / 2)));
            int i;
            for (i = oldsz; i != (int) elmList.size(); i++)
                if (!elmList[i]->allowMove(mdx, mdy))
                    break;
            if (i == (int) elmList.size()) {
                dx = mdx;
                dy = mdy;
            }
        }

        // move the new items
        for (int i = oldsz; i != (int) elmList.size(); i++)
            elmList[i]->move(dx, dy);
    }
    for (int i = oldsz; i < (int) elmList.size(); i++)
        if (elmList[i]->isBoxElm()) {
            CircuitElm::sortBoxes(elmList);  // pasted boxes go behind
            break;
        }
    needAnalyze();
    writeRecoveryToStorage();
}

void CirSim::doSelectAll() {
    for (CircuitElm *ce : *uiElmList)
        ce->setSelected(true);
    enableDisableMenuItems();
}

CirSim::FlipsAllowed CirSim::getFlipsAllowed(CircuitElm *menuElm) {
    std::vector<CircuitElm *> elms;
    if (menuElm != nullptr && !menuElm->selected)
        elms.push_back(menuElm);
    else {
        for (CircuitElm *ce : *uiElmList)
            if (ce->isSelected())
                elms.push_back(ce);
        if (elms.empty())
            elms = *uiElmList;
    }
    FlipsAllowed a;
    for (CircuitElm *ce : elms) {
        a.mirrorX &= ce->canFlipX();
        a.mirrorY &= ce->canFlipY();
        // rotating is a diagonal flip and a vertical one
        a.rotate &= ce->canFlipXY() && ce->canFlipY();
    }
    return a;
}

void CirSim::enableDisableMenuItems() {
    if (cutItem == nullptr)
        return;
    int selCount = countSelected();
    // shortcut keys act on the element under the mouse, so allow them then too
    bool canCopy = selCount > 0 || keyMenuElm() != nullptr;
    cutItem->setEnabled(canCopy);
    copyItem->setEnabled(canCopy);
    FlipsAllowed allowed = getFlipsAllowed(keyMenuElm());
    rotateCCWItem->setEnabled(allowed.rotate);
    rotateCWItem->setEnabled(allowed.rotate);
    mirrorXItem->setEnabled(allowed.mirrorX);
    mirrorYItem->setEnabled(allowed.mirrorY);
    if (duplicateMultipleItem)
        duplicateMultipleItem->setEnabled(selCount > 0);
}

// add n to the last number in a label, keeping its zero padding (foo_009 -> foo_010)
std::string CirSim::incrementLabel(const std::string &s, int n) {
    size_t end = s.size();
    while (end > 0 && !std::isdigit((unsigned char) s[end - 1]))
        end--;
    if (end == 0)
        return s;
    size_t start = end;
    while (start > 0 && std::isdigit((unsigned char) s[start - 1]))
        start--;
    // decimal addition on the digit string, so long numbers don't overflow
    std::string digits = s.substr(start, end - start);
    std::string sum;
    long long carry = n;
    for (int i = (int) digits.size() - 1; i >= 0 || carry > 0; i--) {
        long long d = carry + (i >= 0 ? digits[i] - '0' : 0);
        sum.insert(sum.begin(), (char) ('0' + d % 10));
        carry = d / 10;
    }
    // (leading zeros of the original are kept by the per-digit addition above, so strip any
    // extra ones only down to the original width)
    size_t nz = sum.find_first_not_of('0');
    std::string v = nz == std::string::npos ? "0" : sum.substr(nz);
    if (v.size() < digits.size())
        v.insert(0, digits.size() - v.size(), '0');
    return s.substr(0, start) + v + s.substr(end);
}

// make count copies of the selection, copy i offset by (i*dx, i*dy) grid squares
void CirSim::doDuplicateMultiple(int count, int dx, int dy, bool incLabels) {
    if (countSelected() == 0)
        return;
    std::string s = copyOfSelectedElms();
    pushUndo();
    mouse.clearSelection();
    ResolvedPaste pasted = resolvePastedModels(this, s);
    int g = gridSize;
    for (int i = 1; i <= count; i++) {
        int oldsz = (int) elmList.size();
        loader->readCircuit(pasted.text, CircuitLoader::RC_RETAIN | CircuitLoader::RC_NO_CENTER);
        if (i == 1)
            for (const std::string &name : finishPastedModels(this, pasted.replaced))
                refreshModels(name);
        for (int j = oldsz; j < (int) elmList.size(); j++) {
            CircuitElm *ce = elmList[j];
            if (incLabels && ce->isLabeledNodeElm()) {
                LabeledNodeElm *ln = static_cast<LabeledNodeElm *>(ce);
                ln->text = incrementLabel(ln->text, i);
            }
            ce->move(i * dx * g, i * dy * g);
            ce->setSelected(true);
        }
    }
    for (CircuitElm *ce : elmList)
        if (ce->isBoxElm()) {
            CircuitElm::sortBoxes(elmList);
            break;
        }
    enableDisableMenuItems();
    needAnalyze();
    writeRecoveryToStorage();
}

// Tools > Duplicate Multiple...: ask for the number of copies, the offset between them in grid
// squares, and whether to increment the labeled nodes' numbers
void CirSim::showDuplicateMultipleDialog() {
    if (countSelected() == 0)
        return;
    auto LSq = [](const char *s) { return QString::fromStdString(Locale::LS(s)); };
    QDialog d(this);
    d.setWindowTitle(LSq("Duplicate Multiple"));
    auto *layout = new QVBoxLayout(&d);
    auto *form = new QFormLayout();
    auto *countField = new QLineEdit("1");
    auto *xField = new QLineEdit("0");
    auto *yField = new QLineEdit("1");
    form->addRow(LSq("Number of Copies"), countField);
    form->addRow(LSq("X Offset"), xField);
    form->addRow(LSq("Y Offset"), yField);
    layout->addLayout(form);
    auto *incCheck = new QCheckBox(LSq("Increment labels"));
    incCheck->setChecked(true);
    layout->addWidget(incCheck);
    auto *errorLabel = new QLabel();
    errorLabel->setStyleSheet("color: red;");
    errorLabel->hide();
    layout->addWidget(errorLabel);
    auto *buttons = new QDialogButtonBox(QDialogButtonBox::Ok | QDialogButtonBox::Cancel);
    buttons->button(QDialogButtonBox::Ok)->setText(LSq("OK"));
    buttons->button(QDialogButtonBox::Cancel)->setText(LSq("Cancel"));
    layout->addWidget(buttons);
    countField->selectAll();
    countField->setFocus();

    int count = 0, dx = 0, dy = 0;
    auto error = [&](const char *msg) {
        errorLabel->setText(LSq(msg));
        errorLabel->show();
    };
    connect(buttons, &QDialogButtonBox::rejected, &d, &QDialog::reject);
    connect(buttons, &QDialogButtonBox::accepted, &d, [&] {
        static const QRegularExpression isInt("^\\s*[-+]?\\d+\\s*$");
        if (!isInt.match(countField->text()).hasMatch() || countField->text().trimmed().toInt() < 1)
            return error("Number of copies must be a positive integer.");
        if (!isInt.match(xField->text()).hasMatch() || !isInt.match(yField->text()).hasMatch())
            return error("Offsets must be integers.");
        count = countField->text().trimmed().toInt();
        dx = xField->text().trimmed().toInt();
        dy = yField->text().trimmed().toInt();
        if (count > 1000)
            return error("Too many copies.");
        d.accept();
    });
    if (d.exec() == QDialog::Accepted)
        doDuplicateMultiple(count, dx, dy, incCheck->isChecked());
}
