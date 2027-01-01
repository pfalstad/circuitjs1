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

#include "EditDialog.h"

#include "core/Adjustable.h"

#include <QCheckBox>
#include <QDesktopServices>
#include <QUrl>
#include <QCloseEvent>
#include <QColorDialog>
#include <QComboBox>
#include <QAction>
#include <QApplication>
#include <QHBoxLayout>
#include <QKeyEvent>
#include <QLabel>
#include <QLineEdit>
#include <QPlainTextEdit>
#include <QPushButton>
#include <QTextEdit>
#include <QRegularExpression>
#include <QSignalBlocker>
#include <QTimer>
#include <QToolButton>
#include <QVBoxLayout>
#include <cmath>
#include <stdexcept>

#include "CirSim.h"
#include "Toolbar.h"
#include "core/CircuitElm.h"
#include "core/JsMath.h"
#include "core/JsNumber.h"
#include "core/Locale.h"
#include "core/NumberFormat.h"
#include "elements/VoltageElm.h"

static constexpr double ROOT2 = 1.41421356237309504880;

static QString LS(const std::string &s) { return QString::fromStdString(Locale::LS(s)); }

// strip trailing zeros after decimal point
static std::string noCommaFormat(double v) {
    std::string s = jsToPrecision(v, 10);
    // toPrecision can produce scientific notation for very large/small values; fall back to toString
    if (s.find('e') != std::string::npos || s.find('E') != std::string::npos)
        return jsNumberToString(v);
    if (s.find('.') != std::string::npos) {
        while (!s.empty() && s.back() == '0')
            s.pop_back();
        if (!s.empty() && s.back() == '.')
            s.pop_back();
    }
    return s;
}

static QString editTitle(Editable *ce) {
    std::string title = "Edit Component";
    if (!ce->getEditTitle().empty())
        title = ce->getEditTitle();
    else if (CircuitElm *e = dynamic_cast<CircuitElm *>(ce)) {
        std::string name = e->getElmType();
        if (!name.empty())
            title = "Edit " + std::string(1, (char) std::toupper((unsigned char) name[0])) + name.substr(1);
    }
    return LS(title);
}

EditDialog::EditDialog(Editable *ce, CirSim *f) : Dialog(editTitle(ce), f, Qt::Tool), elm(ce), cframe(f) {
    setAttribute(Qt::WA_DeleteOnClose);
    stateOnly = dynamic_cast<CircuitElm *>(ce) != nullptr && f->isViewingSubcircuit();
    // Element editors are non-modal (see EditDialog.h).  Editors for anything else (models,
    // Other Options) are opened explicitly, so they are modal like other dialogs.
    if (dynamic_cast<CircuitElm *>(ce) == nullptr)
        setWindowModality(Qt::ApplicationModal);

    if (CircuitElm *e = dynamic_cast<CircuitElm *>(ce); e != nullptr && !stateOnly && !f->isReadOnly())
        addTitleWidget(buildActions(e));
    errorLabel = new QLabel();
    errorLabel->setObjectName("errorText");
    errorLabel->hide();
    body->addWidget(errorLabel);

    colsHolder = new QWidget();
    colsRow = new QHBoxLayout(colsHolder);
    colsRow->setContentsMargins(0, 0, 0, 0);
    colsRow->setSpacing(10);
    colsRow->setAlignment(Qt::AlignTop | Qt::AlignLeft);
    colsRow->addStretch();
    body->addWidget(colsHolder);
    activeCol = addColumn();

    buildDialog();

    // Buttons row
    QHBoxLayout *btnRow = new QHBoxLayout();
    QPushButton *applyBtn = new QPushButton(LS("Apply"));
    QPushButton *okBtn = new QPushButton(LS("OK"));
    QPushButton *cancelBtn = new QPushButton(LS("Cancel"));
    applyBtn->setAutoDefault(false);
    okBtn->setAutoDefault(false);
    cancelBtn->setAutoDefault(false);
    btnRow->setSpacing(6);
    btnRow->addWidget(applyBtn);
    btnRow->addStretch(1);
    btnRow->addWidget(okBtn);
    btnRow->addStretch(1);
    btnRow->addWidget(cancelBtn);
    body->addSpacing(10);
    body->addLayout(btnRow);
    connect(applyBtn, &QPushButton::clicked, this, [this] { apply(); });
    connect(okBtn, &QPushButton::clicked, this, [this] {
        if (apply())
            closeDialog();
    });
    connect(cancelBtn, &QPushButton::clicked, this, [this] { closeDialog(); });

    installKeyFilter();
}

QWidget *EditDialog::buildActions(CircuitElm *ce) {
    QWidget *row = new QWidget();
    QHBoxLayout *h = new QHBoxLayout(row);
    h->setContentsMargins(0, 0, 0, 0);
    h->setSpacing(2);
    auto add = [&](const char *tooltip, int glyph) {
        QToolButton *b = new QToolButton();
        b->setIconSize(QSize(16, 16));
        b->setFixedSize(26, 26);
        b->setToolTip(LS(tooltip));
        b->setAccessibleName(LS(tooltip));
        b->setAutoRaise(true);
        // leave the focus where it is (and see eventFilter())
        b->setFocusPolicy(Qt::NoFocus);
        b->setProperty("elmAction", true);
        h->addWidget(b);
        actionButtons.push_back({b, glyph});
        return b;
    };
    using Cmd = CirSim::ElmCommand;
    QToolButton *ccw = add("Rotate CCW", Toolbar::ICON_CCW);
    QToolButton *cw = add("Rotate CW", Toolbar::ICON_CW);
    QToolButton *mx = add("Mirror X", Toolbar::ICON_FLIP_X);
    QToolButton *my = add("Mirror Y", Toolbar::ICON_FLIP_Y);
    h->addSpacing(8);
    QToolButton *del = add("Delete", 0);
    updateActionIcons();

    auto updateFlips = [this, ce, ccw, cw, mx, my] {
        CirSim::FlipsAllowed allowed = cframe->getFlipsAllowed(ce);
        ccw->setEnabled(allowed.rotate);
        cw->setEnabled(allowed.rotate);
        mx->setEnabled(allowed.mirrorX);
        my->setEnabled(allowed.mirrorY);
    };
    for (auto [b, cmd] : {std::pair(ccw, Cmd::RotateCCW), std::pair(cw, Cmd::RotateCW), std::pair(mx, Cmd::MirrorX),
                          std::pair(my, Cmd::MirrorY)})
        connect(b, &QToolButton::clicked, this, [this, ce, cmd = cmd, updateFlips] {
            cframe->runElmCommand(ce, cmd);
            refreshChoices();
            updateFlips();
        });
    connect(del, &QToolButton::clicked, this, [this, ce] {
        CirSim *f = cframe;
        closeDialog();
        f->runElmCommand(ce, Cmd::Delete);
    });
    updateFlips();
    return row;
}

void EditDialog::updateActionIcons() {
    static const char *trashIcon = "<svg><g transform='scale(1.5)' fill='none' stroke='currentColor' stroke-width='1.4' "
                                   "stroke-linecap='round' stroke-linejoin='round'><path d='M2.5 4H13.5M6 4V2.5H10V4"
                                   "M4 4L4.7 13.5H11.3L12 4M6.7 6.5V11M9.3 6.5V11'/></g></svg>";
    const Colors &c = colors();
    const qreal dpr = devicePixelRatioF();
    for (auto [b, glyph] : actionButtons)
        b->setIcon(glyph ? Toolbar::fontIcon(glyph, 16, dpr, {c.text, c.text, c.textDisabled})
                         : Toolbar::svgIcon(trashIcon, 16, dpr, {c.text, c.danger, c.textDisabled}));
}

void EditDialog::themeChanged() {
    Dialog::themeChanged();
    updateActionIcons();
}

void EditDialog::refreshChoices() {
    for (int i = 0; i < (int) fields.size(); i++) {
        std::optional<EditInfo> now = elm->getEditInfo(i);
        if (!now || now->name != fields[i].ei.name)
            continue;
        if (QCheckBox *cb = qobject_cast<QCheckBox *>(fields[i].widget); cb && now->checkbox) {
            QSignalBlocker block(cb);
            cb->setChecked(now->checkbox->state);
        }
        if (QComboBox *sel = qobject_cast<QComboBox *>(fields[i].widget); sel && now->choice) {
            QSignalBlocker block(sel);
            sel->setCurrentIndex(now->choice->selectedIndex);
        }
    }
}

// watch keys and clicks in the dialog and all its widgets (again when it's rebuilt)
void EditDialog::installKeyFilter() {
    installEventFilter(this);
    for (QWidget *w : findChildren<QWidget *>())
        w->installEventFilter(this);
}

bool EditDialog::shouldPassKeyThrough(QKeyEvent *e) {
    if (!untouched || dynamic_cast<CircuitElm *>(elm) == nullptr)
        return false;
    // (a modifier pressed on its own, e.g. Shift on the way to a shortcut, doesn't count)
    int key = e->key();
    if (key == Qt::Key_Shift || key == Qt::Key_Control || key == Qt::Key_Alt || key == Qt::Key_Meta ||
        key == Qt::Key_CapsLock)
        return false;
    untouched = false;
    // (Space toggles a checkbox or opens a dropdown)
    if (key == Qt::Key_Return || key == Qt::Key_Enter || key == Qt::Key_Escape || key == Qt::Key_Space)
        return false;
    QWidget *focus = QApplication::focusWidget();
    if (focus == nullptr || !isAncestorOf(focus))
        return true;
    // keys that move around within the focused field or the editor
    if (key == Qt::Key_Tab || key == Qt::Key_Backtab || key == Qt::Key_Left || key == Qt::Key_Right ||
        key == Qt::Key_Up || key == Qt::Key_Down || key == Qt::Key_Home || key == Qt::Key_End)
        return false;
    if (qobject_cast<QLineEdit *>(focus) || qobject_cast<QTextEdit *>(focus) ||
        qobject_cast<QPlainTextEdit *>(focus)) {
        // a text field (a label, say) takes any key; a numeric one only what starts a number
        if (focus != firstInput || !firstInputNumeric)
            return false;
        QString text = e->text();
        bool startsNumber = !(e->modifiers() & (Qt::ControlModifier | Qt::MetaModifier | Qt::AltModifier)) &&
                            text.size() == 1 && (text[0].isDigit() || text[0] == '.' || text[0] == '-');
        return !startsNumber;
    }
    return true;
}

bool EditDialog::eventFilter(QObject *obj, QEvent *e) {
    // (the rotate, mirror and delete buttons don't count as touching the editor, so that the
    // next key pressed does what it would have done without them)
    if (e->type() == QEvent::MouseButtonPress && !obj->property("elmAction").toBool())
        untouched = false;
    // (a key the focused widget doesn't take goes on to its parents; only look at it once)
    if (e->type() != QEvent::KeyPress || obj != (QApplication::focusWidget() ? QApplication::focusWidget() : this))
        return Dialog::eventFilter(obj, e);
    QKeyEvent *ke = static_cast<QKeyEvent *>(e);
    if (windowModality() != Qt::NonModal || QApplication::activeModalWidget() != nullptr ||
        !shouldPassKeyThrough(ke))
        return Dialog::eventFilter(obj, e);
    // a key pressed right after the editor pops up is meant for the circuit instead
    CirSim *f = cframe;
    std::unique_ptr<QKeyEvent> copy(ke->clone());
    closeDialog();
    f->passKeyToCircuit(copy.get());
    return true;
}

QVBoxLayout *EditDialog::addColumn() {
    QVBoxLayout *col = new QVBoxLayout();
    col->setSpacing(4);
    col->setAlignment(Qt::AlignTop);
    col->addStrut(180);  // minimum width
    // (before the stretch that keeps a wide title from spreading the columns out)
    colsRow->insertLayout(colsRow->count() - 1, col);
    activeColCount = 0;
    return col;
}

void EditDialog::buildDialog() {
    building = true;
    fields.clear();
    for (int i = 0;; i++) {
        std::optional<EditInfo> eio = elm->getEditInfo(i);
        if (!eio)
            break;
        fields.push_back(Field{*eio, nullptr});
    }
    for (int i = 0; i < (int) fields.size(); i++) {
        Field &f = fields[i];
        EditInfo &ei = f.ei;
        if (stateOnly && !ei.isState)
            continue;

        // Start new column when current is full or element requests it
        if (activeColCount > 15 || ei.newColumn)
            activeCol = addColumn();

        if (!ei.name.empty()) {
            QLabel *label = new QLabel(LS(ei.name));
            // names from EditInfo.makeLink() link to help pages, which we bundle
            if (ei.name.find("<a href") != std::string::npos) {
                label->setTextFormat(Qt::RichText);
                connect(label, &QLabel::linkActivated, this, [](const QString &href) {
                    QDesktopServices::openUrl(QUrl::fromLocalFile(CirSim::resourceDir() + "/help/" + href));
                });
            }
            if (activeColCount > 0)
                activeCol->addSpacing(6);
            activeCol->addWidget(label);
        }
        activeColCount++;

        if (ei.choice) {
            QComboBox *sel = new DialogComboBox();
            for (const std::string &item : ei.choice->items)
                sel->addItem(QString::fromStdString(item));
            sel->setCurrentIndex(ei.choice->selectedIndex);
            connect(sel, &QComboBox::currentIndexChanged, this, [this, i](int) { itemStateChanged(i); });
            f.widget = sel;
            activeCol->addWidget(sel);
        } else if (ei.checkbox) {
            QCheckBox *cb = new DialogCheckBox(LS(ei.checkbox->name));
            cb->setChecked(ei.checkbox->state);
            connect(cb, &QCheckBox::toggled, this, [this, i](bool) { itemStateChanged(i); });
            f.widget = cb;
            activeCol->addWidget(cb);
        } else if (ei.button) {
            QPushButton *btn = new QPushButton(LS(ei.button->label));
            btn->setAutoDefault(false);
            connect(btn, &QPushButton::clicked, this, [this, i] { itemStateChanged(i); });
            f.widget = btn;
            activeCol->addWidget(btn);
        } else if (ei.textArea) {
            QPlainTextEdit *ta = new QPlainTextEdit(QString::fromStdString(ei.textArea->value));
            ta->setMinimumSize(320, 80);
            f.widget = ta;
            if (!firstInput)
                firstInput = ta;
            activeCol->addWidget(ta);
            closeOnEnter = false;
        } else if (ei.text && ei.isColor) {
            // a swatch that opens a color picker
            QPushButton *btn = new QPushButton();
            btn->setAutoDefault(false);
            btn->setFixedWidth(180);
            auto setSwatch = [btn](const QString &c) {
                btn->setProperty("color", c);
                btn->setText(c);
                btn->setStyleSheet(QString("QPushButton { background: %1; color: %2; }")
                                       .arg(c, QColor(c).lightness() > 128 ? "black" : "white"));
            };
            setSwatch(QString::fromStdString(*ei.text));
            connect(btn, &QPushButton::clicked, this, [this, btn, setSwatch] {
                QColor c = QColorDialog::getColor(QColor(btn->property("color").toString()), this);
                if (c.isValid())
                    setSwatch(c.name());
            });
            f.widget = btn;
            activeCol->addWidget(btn);
        } else {
            // Plain text input
            QLineEdit *inp = new QLineEdit();
            inp->setFixedWidth(194);
            f.widget = inp;
            if (!firstInput) {
                firstInput = inp;
                firstInputNumeric = !ei.text;
            }
            if (ei.text) {
                inp->setText(QString::fromStdString(*ei.text));
                activeCol->addWidget(inp);
            } else {
                inp->setText(QString::fromStdString(unitString(ei)));
                QWidget *row = makeValueStepperRow(i);
                // (the "-"/"+" buttons too)
                if (ei.disabled)
                    row->setEnabled(false);
                activeCol->addWidget(row);
            }
        }
        if (ei.note) {
            QLabel *note = new QLabel(LS(*ei.note));
            note->setWordWrap(true);
            note->setObjectName("note");  // small and dimmed
            activeCol->addWidget(note);
        }
        if (ei.disabled && f.widget) {
            f.widget->setEnabled(false);
            if (firstInput == f.widget)
                firstInput = nullptr;
        }
    }
    building = false;

    // focus the first text field, with its value selected so typing replaces it.  This is done
    // right away (not on the next event loop pass) so that keys typed as the dialog opens go
    // into it, rather than to the main window.
    if (firstInput) {
        firstInput->setFocus();
        if (QLineEdit *le = qobject_cast<QLineEdit *>(firstInput))
            le->selectAll();
    }
}

// A text field with "-"/"+" buttons that step the value.  Component values (R/L/C, etc.)
// step through the E12 preferred-value series; dimensionless fields and voltage sources
// just step by 1.  Holding a button down repeats the step.
QWidget *EditDialog::makeValueStepperRow(int idx) {
    QWidget *row = new QWidget();
    QHBoxLayout *h = new QHBoxLayout(row);
    h->setContentsMargins(0, 0, 0, 0);
    h->setSpacing(2);
    auto makeButton = [&](const QString &text, int dir) {
        QPushButton *b = new QPushButton(text);
        b->setAutoDefault(false);
        b->setProperty("stepper", true);
        b->setFixedWidth(26);
        b->setAutoRepeat(true);
        b->setAutoRepeatDelay(400);
        b->setAutoRepeatInterval(120);
        connect(b, &QPushButton::clicked, this, [this, idx, dir] { stepValue(idx, dir); });
        return b;
    };
    h->addWidget(makeButton(QString::fromUtf8("−"), -1));
    h->addWidget(fields[idx].widget);
    h->addWidget(makeButton("+", 1));
    return row;
}

void EditDialog::stepValue(int idx, int dir) {
    Field &f = fields[idx];
    double cur;
    try {
        cur = parseUnitsEi(f);
    } catch (std::exception &) {
        cur = f.ei.value;
    }
    bool linearStep = f.ei.dimensionless || f.ei.unitStep;
    double next = linearStep ? cur + dir : stepE12(cur, dir);
    // just update the displayed text, like typing a new value would; actually committing
    // it to the element happens on Apply/OK like normal, so Cancel still works correctly
    static_cast<QLineEdit *>(f.widget)->setText(QString::fromStdString(unitStringVal(&f.ei, next)));
}

double EditDialog::stepE12(double value, int dir) {
    const int n = sizeof(E12) / sizeof(E12[0]);
    if (value == 0)
        return dir > 0 ? E12[0] : -E12[0];
    double sgn = value < 0 ? -1 : 1;
    double av = std::abs(value);
    double decade = std::floor(jsmath::log10(av));
    int idx = 0;
    for (int i = 0; i < n; i++) {
        if (E12[i] * jsmath::pow(10, decade) <= av * 1.0000001)
            idx = i;
    }
    idx += dir;
    if (idx < 0) {
        idx = n - 1;
        decade--;
    } else if (idx >= n) {
        idx = 0;
        decade++;
    }
    return sgn * E12[idx] * jsmath::pow(10, decade);
}

std::string EditDialog::unitString(const EditInfo &ei) {
    if (VoltageElm *ve = dynamic_cast<VoltageElm *>(elm)) {
        if (ve->useRmsDisplay(ei.value))
            return unitStringVal(&ei, ei.value * ve->getRmsMultiplier()) + "rms";
    }
    return unitStringVal(&ei, ei.value);
}

std::string EditDialog::unitStringVal(const EditInfo *ei, double v) {
    double va = std::abs(v);
    if (ei != nullptr && ei->dimensionless) return noCommaFormat(v);
    if (!std::isfinite(va)) return noCommaFormat(v);
    if (v == 0) return "0";
    if (va < 1e-12) return noCommaFormat(v * 1e15) + "f";
    if (va < 1e-9) return noCommaFormat(v * 1e12) + "p";
    if (va < 1e-6) return noCommaFormat(v * 1e9) + "n";
    if (va < 1e-3) return noCommaFormat(v * 1e6) + "u";
    if (va < 1) return noCommaFormat(v * 1e3) + "m";
    if (va < 1e3) return noCommaFormat(v);
    if (va < 1e6) return noCommaFormat(v * 1e-3) + "k";
    if (va < 1e9) return noCommaFormat(v * 1e-6) + "M";
    return noCommaFormat(v * 1e-9) + "G";
}

static std::string trim(const std::string &s) {
    size_t a = s.find_first_not_of(" \t\r\n");
    if (a == std::string::npos)
        return "";
    size_t b = s.find_last_not_of(" \t\r\n");
    return s.substr(a, b - a + 1);
}

static bool endsWith(const std::string &s, const std::string &suffix) {
    return s.size() >= suffix.size() && s.compare(s.size() - suffix.size(), suffix.size(), suffix) == 0;
}

double EditDialog::parseUnitsEi(Field &f) {
    std::string s = trim(static_cast<QLineEdit *>(f.widget)->text().toStdString());
    if (VoltageElm *ve = dynamic_cast<VoltageElm *>(elm)) {
        if (endsWith(s, "rms")) {
            s = trim(s.substr(0, s.size() - 3));
            double rmsMult = ve->getRmsMultiplier();
            if (rmsMult > 0)
                return parseUnits(s) / rmsMult;
        }
    }
    return parseUnits(s);
}

double EditDialog::parseUnits(std::string s) {
    s = trim(s);
    double rmsMult = 1;
    if (endsWith(s, "rms")) {
        s = trim(s.substr(0, s.size() - 3));
        rmsMult = ROOT2;
    }
    QString qs = QString::fromStdString(s);
    // rewrite shorthand e.g. "2k2" -> "2.2k", "4R7" -> "4.7R"
    static const QRegularExpression shorthand(QStringLiteral("([0-9]+)([pPnNuU\u00b5\u03bcmMkKgGrR])([0-9]+)"));
    QRegularExpressionMatch sm = shorthand.match(qs);
    if (sm.hasMatch())
        qs.replace(sm.capturedStart(), sm.capturedLength(), sm.captured(1) + "." + sm.captured(3) + sm.captured(2));

    // split into the number (maybe in scientific notation) and what follows it
    static const QRegularExpression number(R"(^([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)\s*(.*)$)");
    QRegularExpressionMatch m = number.match(qs);
    if (!m.hasMatch())
        throw std::runtime_error("invalid number: \"" + s + "\"");
    QString suffix = m.captured(2);
    double mult = 1;
    // an SI prefix, which may have a unit after it ("10u", "10uF", "4.7 kohm", "1 MHz")
    static const QRegularExpression prefix(
        QStringLiteral("^(meg|[fpnu\u00b5\u03bcmkg])\\s*(?:[fhvawsr]|ah|sec|hz|ohms?|[\u03a9\u2126])?$"),
        QRegularExpression::CaseInsensitiveOption);
    // text after a number that can't be just a unit: it starts with punctuation ("1:10", "1,5k"), a
    // prefix or a multiplication sign ("5x10^3"), is an unfinished exponent ("5e") or an unsupported
    // prefix ("10T"), has another number in it ("5V1", "5V 1k"), or is peak-to-peak
    static const QRegularExpression notAUnit(
        QStringLiteral("^(?:[^a-z%\\x{80}-\\x{ffff}]|[fpnu\u00b5\u03bcmkgx\u00d7\u00b7\u2212]|[et]$|[a-z]\\d)|\\s[\\d.]|p-?p$"),
        QRegularExpression::CaseInsensitiveOption);
    static const QRegularExpression isAUnit("^(?:kg|nm|farad)", QRegularExpression::CaseInsensitiveOption);
    QRegularExpressionMatch pm = prefix.match(suffix);
    if (pm.hasMatch()) {
        QString p = pm.captured(1);
        switch (p.size() == 1 ? p[0].unicode() : 0) {
        case 'f': case 'F': mult = 1e-15; break;
        case 'p': case 'P': mult = 1e-12; break;
        case 'n': case 'N': mult = 1e-9; break;
        case 'u': case 'U':
        case 0xb5: case 0x3bc: mult = 1e-6; break;
        case 'm': mult = 1e-3; break;
        case 'k': case 'K': mult = 1e3; break;
        case 'G': case 'g': mult = 1e9; break;
        default: mult = 1e6; break;  // "M" or "meg"
        }
    } else if (notAUnit.match(suffix).hasMatch() && !isAUnit.match(suffix).hasMatch()) {
        // anything else is a unit without a prefix ("60 Hz", "0.5 V/ns"), unless it looks like more
        // than that.  Don't use just the number then: it would be 1 for "1,5k" and 5 for "5Vpp"
        throw std::runtime_error("invalid value: \"" + s + "\"");
    }
    return parseFloatStrict(m.captured(1).toStdString()) * mult * rmsMult;
}

void EditDialog::syncFromWidget(Field &f) {
    EditInfo &ei = f.ei;
    if (!f.widget)
        return;
    if (ei.choice)
        ei.choice->selectedIndex = static_cast<QComboBox *>(f.widget)->currentIndex();
    else if (ei.checkbox)
        ei.checkbox->state = static_cast<QCheckBox *>(f.widget)->isChecked();
    else if (ei.textArea)
        ei.textArea->value = static_cast<QPlainTextEdit *>(f.widget)->toPlainText().toStdString();
    else if (ei.text && ei.isColor)
        ei.textf = TextField{f.widget->property("color").toString().toStdString()};
    else if (QLineEdit *le = qobject_cast<QLineEdit *>(f.widget))
        ei.textf = TextField{le->text().toStdString()};
}

bool EditDialog::hasStateFields(Editable *elm) {
    for (int i = 0;; i++) {
        std::optional<EditInfo> ei = elm->getEditInfo(i);
        if (!ei)
            return false;
        if (ei->isState)
            return true;
    }
}

bool EditDialog::apply() {
    for (int i = 0; i != (int) fields.size(); i++) {
        Field &f = fields[i];
        EditInfo &ei = f.ei;
        if ((stateOnly && !ei.isState) || ei.disabled)
            continue;
        syncFromWidget(f);
        ei.error.reset();
        if (ei.textf && !ei.text) {
            try {
                ei.value = parseUnitsEi(f);
            } catch (std::exception &) {
                // (unless it's what we showed for the current value, e.g. NaN)
                if (ei.textf->value != unitString(ei))
                    ei.setError("Invalid value");
            }
        }
        if (!ei.error) {
            if (ei.positive && ei.value <= 0)
                ei.setError("must be > 0");
            if (ei.nonNegative && ei.value < 0)
                ei.setError("must be >= 0");
            if (ei.integer && (!std::isfinite(ei.value) || ei.value != std::trunc(ei.value)))
                ei.setError("must be an integer");
        }
        // choices, checkboxes and buttons are handled via itemStateChanged, not apply.
        // (Re-running their setEditValue here is redundant and can have side effects,
        // e.g. GateElm's checkboxes rebuild the dialog, which discarded later fields.)
        if (ei.button || ei.choice || ei.checkbox)
            continue;
        if (!ei.error)
            elm->setEditValue(i, ei);
        if (ei.error) {
            std::string field = ei.errorFieldName.value_or(ei.name);
            // setError() takes untranslated text (or text already run through LSF())
            std::string err = Locale::LS(*ei.error);
            std::string msg = !field.empty() ? Locale::LS(field) + ": " + err : err;
            errorLabel->setText(QString::fromStdString(msg));
            errorLabel->show();
            return false;
        }
        // update slider if any
        if (CircuitElm *ce = dynamic_cast<CircuitElm *>(elm)) {
            Adjustable *adj = cframe->findAdjustable(ce, i);
            if (adj != nullptr)
                adj->setSliderValue(ei.value);
        }
    }
    errorLabel->hide();
    cframe->needAnalyze();
    return true;
}

void EditDialog::itemStateChanged(int idx) {
    if (building)
        return;
    Field &f = fields[idx];
    EditInfo &ei = f.ei;
    if (ei.disabled)
        return;
    bool changed = false;
    bool applied = false;
    bool applyFailed = false;

    // for buttons, choices and checkboxes, apply pending text-field changes first
    // (in case setEditValue rebuilds the dialog, which would discard them)
    if ((ei.button || ei.choice || ei.checkbox) && !ei.newDialog) {
        applyFailed = !apply();
        applied = true;
    }

    syncFromWidget(fields[idx]);
    elm->setEditValue(idx, fields[idx].ei);
    if (fields[idx].ei.newDialog)
        changed = true;
    cframe->needAnalyze();

    if (changed) {
        if (!applied)
            apply();
        // rebuilding destroys the widget that sent this signal, so do it afterwards.  The
        // error shown is from before this change, which may have fixed it (say, checking an
        // SRAM's Hex Display after typing hex contents), so check again
        QTimer::singleShot(0, this, [this, applyFailed] {
            resetDialog();
            if (applyFailed)
                apply();
        });
    }
}

void EditDialog::resetDialog() {
    clearDialog();
    buildDialog();
    installKeyFilter();
    adjustSize();
}

void EditDialog::clearDialog() {
    // replace the columns holder wholesale; that deletes all the field widgets
    QLayout *main = layout();
    QWidget *fresh = new QWidget();
    QHBoxLayout *row = new QHBoxLayout(fresh);
    row->setContentsMargins(0, 0, 0, 0);
    row->setSpacing(10);
    row->setAlignment(Qt::AlignTop | Qt::AlignLeft);
    row->addStretch();
    main->replaceWidget(colsHolder, fresh);
    colsHolder->deleteLater();
    colsHolder = fresh;
    colsRow = row;
    activeCol = addColumn();
    firstInput = nullptr;
    firstInputNumeric = false;
    fields.clear();
}

void EditDialog::keyPressEvent(QKeyEvent *e) {
    if (e->key() == Qt::Key_Escape) {
        closeDialog();
        return;
    }
    if ((e->key() == Qt::Key_Return || e->key() == Qt::Key_Enter) && closeOnEnter) {
        if (apply())
            closeDialog();
        return;
    }
    Dialog::keyPressEvent(e);
}

void EditDialog::closeDialog() {
    close();
}

void EditDialog::closeEvent(QCloseEvent *e) {
    cframe->editDialogClosed(this);
    Dialog::closeEvent(e);
}
