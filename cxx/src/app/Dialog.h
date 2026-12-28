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

#include <QCheckBox>
#include <QColor>
#include <QComboBox>
#include <QDialog>

class QHBoxLayout;
class QLabel;
class QVBoxLayout;

// A dialog that looks like the web version's (Dialog.ts and style.css): a rounded panel with its
// own title instead of the system's title bar, moved by dragging any part that isn't a control.
class Dialog : public QDialog {
public:
    Dialog(const QString &title, QWidget *parent, Qt::WindowFlags flags = Qt::Dialog);

    // the colors from style.css that dialogs use, for the current UI theme
    struct Colors {
        QColor surface, surfaceRaised, hover, border, borderStrong;
        QColor text, textMuted, textDisabled, accent, accentSubtle, focusRing, danger;
    };
    static const Colors &colors();

protected:
    // the UI theme changed (call this one too when overriding)
    virtual void themeChanged();
    // put a widget at the right end of the title's row
    void addTitleWidget(QWidget *w);

    void paintEvent(QPaintEvent *e) override;
    void mousePressEvent(QMouseEvent *e) override;
    void mouseMoveEvent(QMouseEvent *e) override;
    void mouseReleaseEvent(QMouseEvent *e) override;

    QVBoxLayout *body;  // the dialog's contents go here

private:
    QHBoxLayout *titleRow;
    bool dragPending = false;  // mouse pressed, but not moved far enough to be a drag yet
    bool dragging = false;     // moving the dialog ourselves, if the system can't
    QPoint dragStart, dragOrigPos;
};

// a checkbox and a dropdown whose check mark and arrow are drawn in the theme's colors (a style
// sheet can only use image files for them)
class DialogCheckBox : public QCheckBox {
public:
    explicit DialogCheckBox(const QString &text) : QCheckBox(text) {
        // the Mac style's margins for its own checkboxes would shift the whole column over
        setAttribute(Qt::WA_LayoutUsesWidgetRect);
    }

protected:
    void paintEvent(QPaintEvent *e) override;
};

class DialogComboBox : public QComboBox {
protected:
    void paintEvent(QPaintEvent *e) override;
};
