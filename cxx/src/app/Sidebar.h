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

#include <QBoxLayout>
#include <algorithm>
#include <vector>

#include <QWidget>

class CirSim;
class QLabel;
class QPushButton;
class QSlider;
class QVBoxLayout;
class Scrollbar;

// the panel on the right: run/stop, reset, speed sliders, circuit title
// (the verticalPanel in UIManager.ts)
class Sidebar : public QWidget {
public:
    // default width; the user can drag the sidebar's left edge to resize it between
    // MIN_WIDTH and MAX_WIDTH (never beyond half the window), or past COLLAPSE_WIDTH to hide it
    static constexpr int WIDTH = 166;
    static constexpr int MIN_WIDTH = 128;
    static constexpr int MAX_WIDTH = 400;
    static constexpr int COLLAPSE_WIDTH = 64;
    // a fifth of the window, 128 to 166px
    static int defaultWidth(int windowWidth) { return std::max(MIN_WIDTH, std::min(WIDTH, windowWidth / 5)); }

    explicit Sidebar(CirSim *app);

    // refresh controls from the app's state (after loading a circuit, etc.)
    void sync();
    void setSimRunning(bool running);
    void setPowerBarEnable(bool enabled);
    void setCircuitTitle(const QString &title);
    // the Start/Stop/Cancel Test buttons (--testui)
    void addTestButtons();
    QString circuitTitle() const;

    // the circuit's sliders (Adjustable, VarRailElm, etc.), added at the bottom like the
    // TS version's addWidgetToVerticalPanel()
    void addSlider(Scrollbar *sb);
    void removeSlider(Scrollbar *sb);
    void updateSlider(Scrollbar *sb);
    // element buttons (PanelButton), added the same way
    void addButton(struct PanelButton *b);
    void removeButton(struct PanelButton *b);
    void updateButton(struct PanelButton *b);
    void layoutButton(struct PanelButton *b);
    // the UI theme changed
    void refreshTheme();

protected:
    void resizeEvent(QResizeEvent *e) override;
    // hovering a slider highlights its element
    bool eventFilter(QObject *obj, QEvent *e) override;

private:
    CirSim *app;
    QPushButton *resetButton;
    QPushButton *runStopButton;
    QBoxLayout *runButtons = nullptr;
    QSlider *speedBar;
    QSlider *currentBar;
    QSlider *powerBar;
    QLabel *powerLabel;
    QLabel *titleLabel;
    QVBoxLayout *layout;
    std::vector<QLabel *> mutedLabels;  // small, dimmed section labels
    void styleLabel(QLabel *l);
    void updateRunButtonsDirection();
    std::vector<struct PanelButton *> panelButtons;
};
