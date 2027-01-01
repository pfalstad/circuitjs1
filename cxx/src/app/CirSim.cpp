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

#include "CirSim.h"

#include <QAction>
#include <QDateTime>
#include <QApplication>
#include <QCursor>
#include <QScreen>
#include <QStyle>
#include <QFile>
#include <QFileDialog>
#include <QFileInfo>
#include <QHBoxLayout>
#include <QVBoxLayout>
#include <QKeyEvent>
#include <QLocale>
#include <QMenuBar>
#include <QCloseEvent>
#include <QMessageBox>
#include <QPushButton>
#include <QStandardPaths>
#include <QRegularExpression>
#include <QDir>
#include <QPainter>
#include <QTextStream>
#include <QUrl>
#include <QEnterEvent>
#include <QSplitter>
#include <QGuiApplication>
#include <QActionGroup>
#include <QStyleHints>
#include <QLabel>
#include <QDesktopServices>
#include <chrono>
#include <regex>
#include <functional>
#include <cmath>

#include "PerfMonitor.h"
#include "QtGraphics.h"
#include "elements/LinkElm.h"
#include "Sidebar.h"
#include "ShortcutsDialog.h"
#include "Toolbar.h"
#include "ConsoleDialog.h"
#include "EditDialog.h"
#include "EditPinLayoutDialog.h"
#include "EditOptions.h"
#include "EditTimeStep.h"
#include "EditSubcircuitModelDialog.h"
#include "QtStorage.h"
#include "SubcircuitBar.h"
#include "ModelManagerDialog.h"
#include "core/CircuitElm.h"
#include "core/ElementFactory.h"
#include "core/JsMath.h"
#include "core/JsNumber.h"
#include "core/Locale.h"
#include "core/Scope.h"
#include "core/CircuitXMLSerializer.h"
#include "core/TestManager.h"
#include "core/CustomLogicModel.h"
#include "core/ModelTypes.h"
#include "core/MosfetModel.h"
#include "core/RelayModel.h"
#include "core/SubcircuitModel.h"
#include "AudioPlayer.h"
#include "LiveAudioPlayer.h"
#include "elements/AudioOutputElm.h"
#include "CommandPalette.h"
#include "CommandPaletteRegistry.h"
#include "core/PanelButton.h"
#include "elements/CapacitorElm.h"
#include "elements/InductorElm.h"
#include "elements/ResistorElm.h"
#include "elements/RoutedWireElm.h"
#include "elements/ScopeElm.h"
#include "elements/SubcircuitElm.h"
#include "elements/SwitchElm.h"
#include "core/DiodeModel.h"
#include "core/TransistorModel.h"
#include "core/WireConverter.h"

CircuitCanvas::CircuitCanvas(CirSim *a) : QWidget(a), app(a) {
    setAttribute(Qt::WA_OpaquePaintEvent);
    setMouseTracking(true);
    setFocusPolicy(Qt::StrongFocus);
}

void CircuitCanvas::keyPressEvent(QKeyEvent *e) { app->handleKey(e); }
void CircuitCanvas::keyReleaseEvent(QKeyEvent *e) { app->handleKeyRelease(e); }

bool CircuitCanvas::event(QEvent *e) {
    // a switch's keyboard shortcut wins over a menu shortcut for the same key (element
    // shortcuts are single letters), as in the web version
    if (e->type() == QEvent::ShortcutOverride && app->isSwitchKey(static_cast<QKeyEvent *>(e))) {
        e->accept();
        return true;
    }
    return QWidget::event(e);
}

void CircuitCanvas::contextMenuEvent(QContextMenuEvent *e) {
    // make sure the menu is for what's under the pointer right now
    QMouseEvent move(QEvent::MouseMove, e->pos(), e->globalPos(), Qt::NoButton, Qt::NoButton, e->modifiers());
    app->mouse.onMouseMove(&move);
    app->doPopupMenu(e->globalPos());
}

void CircuitCanvas::paintEvent(QPaintEvent *) {
    QPainter painter(this);
    app->updateCircuit(painter);
}

void CircuitCanvas::mousePressEvent(QMouseEvent *e) {
    setFocus();
    app->mouse.onMouseDown(e);
}
void CircuitCanvas::mouseMoveEvent(QMouseEvent *e) { app->mouse.onMouseMove(e); }
void CircuitCanvas::mouseReleaseEvent(QMouseEvent *e) { app->mouse.onMouseUp(e); }
void CircuitCanvas::mouseDoubleClickEvent(QMouseEvent *e) { app->mouse.onDoubleClick(e); }
void CircuitCanvas::wheelEvent(QWheelEvent *e) { app->mouse.onMouseWheel(e); }
void CircuitCanvas::leaveEvent(QEvent *) { app->mouse.onMouseOut(); }

void CircuitCanvas::resizeEvent(QResizeEvent *e) {
    QWidget::resizeEvent(e);
    // recenter if the window was resized in the last second, as in the web version
    // (but not when the canvas resizes because a panel was toggled)
    if (QDateTime::currentMSecsSinceEpoch() - app->lastResizeTime < 1000)
        app->centerCircuit();
}

void CirSim::resizeEvent(QResizeEvent *e) {
    lastResizeTime = QDateTime::currentMSecsSinceEpoch();
    QMainWindow::resizeEvent(e);
    // the layout may already have resized the canvas before we got here
    centerCircuit();
}

// the splitter between the canvas and the sidebar.  the sidebar's width (or that it's hidden)
// is remembered; double-clicking the handle goes back to the default width
class SidebarSplitter : public QSplitter {
public:
    explicit SidebarSplitter(CirSim *app) : QSplitter(Qt::Horizontal, app), app(app) {
        setHandleWidth(5);
        setChildrenCollapsible(true);
        connect(this, &QSplitter::splitterMoved, this, [this] { saveWidth(); });
    }

    // the sidebar's width when it was last shown (for restoring it after hiding)
    int shownWidth = Sidebar::WIDTH;

    void restore() {
        std::optional<std::string> w = Storage::localStorage->getItem("sidebarWidth");
        int width = w ? std::atoi(w->c_str()) : 0;
        if (width <= 0)
            width = Sidebar::defaultWidth(this->width());
        shownWidth = clampWidth(width);
        bool collapsed = Storage::localStorage->getItem("sidebarCollapsed").value_or("false") == "true";
        setSidebarWidth(collapsed ? 0 : shownWidth);
    }

    void resetWidth() {
        Storage::localStorage->removeItem("sidebarWidth");
        Storage::localStorage->setItem("sidebarCollapsed", "false");
        shownWidth = clampWidth(Sidebar::defaultWidth(width()));
        setSidebarWidth(shownWidth);
    }

    int clampWidth(int w) const {
        int max = std::min(Sidebar::MAX_WIDTH, width() / 2);
        return std::max(Sidebar::MIN_WIDTH, std::min(w, std::max(max, Sidebar::MIN_WIDTH)));
    }

protected:
    QSplitterHandle *createHandle() override;

    void resizeEvent(QResizeEvent *e) override {
        // never beyond half the window; a window too small for the sidebar's width shrinks it
        if (count() > 1)
            widget(1)->setMaximumWidth(std::max(Sidebar::MIN_WIDTH, std::min(Sidebar::MAX_WIDTH, width() / 2)));
        QSplitter::resizeEvent(e);
    }

private:
    CirSim *app;

    void setSidebarWidth(int w) {
        int total = std::max(width(), w + 200);
        setSizes({total - w, w});
    }

    void saveWidth() {
        int w = sizes().value(1);
        bool collapsed = w == 0;
        Storage::localStorage->setItem("sidebarCollapsed", collapsed ? "true" : "false");
        if (!collapsed) {
            shownWidth = w;
            Storage::localStorage->setItem("sidebarWidth", std::to_string(w));
        }
    }
};

class SidebarSplitterHandle : public QSplitterHandle {
public:
    SidebarSplitterHandle(Qt::Orientation o, SidebarSplitter *s) : QSplitterHandle(o, s), splitter(s) {
        setToolTip(QString::fromStdString(Locale::LS("Drag to resize the sidebar; double-click to reset")));
    }

protected:
    void mouseDoubleClickEvent(QMouseEvent *) override { splitter->resetWidth(); }
    void paintEvent(QPaintEvent *) override {
        // a line in the accent color while hovered or dragged
        QPainter p(this);
        QColor c = underMouse() ? palette().color(QPalette::Highlight) : palette().color(QPalette::Mid);
        p.fillRect(underMouse() ? rect() : QRect(width() - 1, 0, 1, height()), c);
    }
    void enterEvent(QEnterEvent *e) override {
        QSplitterHandle::enterEvent(e);
        update();
    }
    void leaveEvent(QEvent *e) override {
        QSplitterHandle::leaveEvent(e);
        update();
    }

private:
    SidebarSplitter *splitter;
};

QSplitterHandle *SidebarSplitter::createHandle() { return new SidebarSplitterHandle(orientation(), this); }

CirSim::CirSim() {
    sim = std::make_unique<SimulationManager>(this);
    qApp->installEventFilter(this);
    scopeManagerOwner = std::make_unique<ScopeManager>(this);
    scopeManager = scopeManagerOwner.get();
    loader = std::make_unique<CircuitLoader>(this, sim.get());
    undoManager = std::make_unique<UndoManager>(this);
    // saved settings and subcircuit models, kept across sessions
    storage = std::make_unique<QtStorage>();
    Storage::localStorage = storage.get();
    loadLocale();
    readRecovery();
    CircuitElm::initClass(this, sim.get());
    registerElements();
    loadOptions();
    applyTheme();
    setColors();
    setWheelSensitivity();

    // toolbar above the canvas, left of the sidebar (like the web version).  dragging the
    // sidebar's left edge resizes it, or hides it if dragged far enough
    SidebarSplitter *splitter = new SidebarSplitter(this);
    sidebarSplitter = splitter;
    QWidget *leftWidget = new QWidget();
    QVBoxLayout *left = new QVBoxLayout(leftWidget);
    left->setContentsMargins(0, 0, 0, 0);
    left->setSpacing(0);
    canvas = new CircuitCanvas(this);
    sidebar = new Sidebar(this);
    createMenus();  // before the toolbar: the Draw menu supplies its tooltips
    toolbar = new Toolbar(this);
    subcircuitBar = new SubcircuitBar(this);
    left->addWidget(toolbar);
    left->addWidget(subcircuitBar);
    left->addWidget(canvas, 1);
    splitter->addWidget(leftWidget);
    splitter->addWidget(sidebar);
    splitter->setStretchFactor(0, 1);
    splitter->setStretchFactor(1, 0);
    splitter->setCollapsible(0, false);
    splitter->setCollapsible(1, true);
    setCentralWidget(splitter);
    updateToolbar();
    // the UI theme (or the system's light/dark setting) changed
    connect(QGuiApplication::styleHints(), &QStyleHints::colorSchemeChanged, this, [this] {
        if (toolbar)
            toolbar->refreshTheme();
        sidebar->refreshTheme();
    });
    undoManager->enableUndoRedo();
    // center on the screen under the mouse, shrinking to fit small screens
    QScreen *screen = QGuiApplication::screenAt(hasPosOverride ? posOverride : QCursor::pos());
    if (!screen)
        screen = QGuiApplication::primaryScreen();
    QRect avail = screen->availableGeometry();
    QSize size(std::min(1400, avail.width()), std::min(860, avail.height()));
    QRect geom = QStyle::alignedRect(Qt::LeftToRight, Qt::AlignCenter, size, avail);
    if (hasPosOverride) {
        // cascaded from another window; wrap to the top-left if it would go off screen
        geom.moveTopLeft(posOverride);
        if (!avail.contains(geom))
            geom.moveTopLeft(avail.topLeft());
    }
    setGeometry(geom);
    // (once the window has its size, so the splitter knows its width)
    QTimer::singleShot(0, this, [this] { sidebarSplitter->restore(); });

    try {
        loadModelsFromStorage();
    } catch (std::exception &e) {
        SimulationManager::console(std::string("Exception: ") + e.what());
    }

    // the TS version redraws on a 16ms timer while the simulation runs
    connect(&timer, &QTimer::timeout, canvas, [this] {
        if (runningTest())
            runTestBatches();
        canvas->update();
    });
    timer.start(16);
}

CirSim::~CirSim() {
    timer.stop();
    cutItem = nullptr;  // stop enableDisableMenuItems() looking at deleted elements
    resetSubcircuitView();
    deleteAllElms();
    processFreeList();
    Storage::localStorage = nullptr;
}

void CirSim::createMenus() {
    createFileMenu();

    QMenu *edit = menuBar()->addMenu(menuTitle("Edit", tr("&Edit")));
    auto LSq = [](const char *str) { return QString::fromStdString(Locale::LS(str)); };
    // an Edit menu item; editing commands are disabled while viewing a subcircuit
    auto addEditItem = [&](const char *name, QKeySequence key, std::function<void()> fn, bool editing = true) {
        QAction *a = edit->addAction(LSq(name));
        if (!key.isEmpty())
            a->setShortcut(key);
        connect(a, &QAction::triggered, this, [this, fn, editing] {
            if (editing && isReadOnly()) {
                alertReadOnly();
                return;
            }
            fn();
        });
        return a;
    };
    undoItem = addEditItem("Undo", QKeySequence::Undo, [this] { undoManager->doUndo(); });
    redoItem = addEditItem("Redo", QKeySequence(Qt::CTRL | Qt::Key_Y), [this] { undoManager->doRedo(); });
    redoItem->setShortcuts({QKeySequence(Qt::CTRL | Qt::Key_Y), QKeySequence::Redo});
    edit->addSeparator();
    cutItem = addEditItem("Cut", QKeySequence::Cut, [this] { doCut(keyMenuElm()); });
    // copying doesn't change anything, so it's allowed (e.g. when viewing a subcircuit)
    copyItem = addEditItem("Copy", QKeySequence::Copy, [this] { doCopy(keyMenuElm()); }, false);
    pasteItem = addEditItem("Paste", QKeySequence::Paste, [this] { doPaste(); });
    duplicateItem = addEditItem("Duplicate", QKeySequence(Qt::CTRL | Qt::Key_D), [this] { doDuplicate(keyMenuElm()); });
    edit->addSeparator();
    addEditItem("Select All", QKeySequence::SelectAll, [this] { doSelectAll(); }, false);
    edit->addSeparator();
    searchItem = addEditItem("Find Component/Command...", QKeySequence(), [this] { openCommandPalette(); }, false);
    setPaletteShortcut(QKeySequence("/"));
    addEditItem(QLocale::system().territory() == QLocale::UnitedStates ? "Center Circuit" : "Centre Circuit", QKeySequence(), [this] {
        pushUndo();
        centerCircuit();
    });
    addEditItem("Zoom 100%", QKeySequence(Qt::Key_0), [this] { mouse.setCircuitScale(1, true); repaint(); }, false);
    QAction *zoomIn = addEditItem("Zoom In", QKeySequence(Qt::Key_Plus), [this] { mouse.zoomCircuit(20, true); repaint(); }, false);
    zoomIn->setShortcuts({QKeySequence(Qt::Key_Plus), QKeySequence(Qt::Key_Equal)});
    addEditItem("Zoom Out", QKeySequence(Qt::Key_Minus), [this] { mouse.zoomCircuit(-20, true); repaint(); }, false);
    mirrorXItem = addEditItem("Mirror X", QKeySequence(), [this] { mirrorX(keyMenuElm()); });
    mirrorYItem = addEditItem("Mirror Y", QKeySequence(), [this] { mirrorY(keyMenuElm()); });
    rotateCCWItem = addEditItem("Rotate CCW", QKeySequence(), [this] { rotateCCW(keyMenuElm()); });
    rotateCWItem = addEditItem("Rotate CW", QKeySequence(), [this] { rotateCW(keyMenuElm()); });
    shortcutCommandItems = {mirrorXItem, mirrorYItem, rotateCCWItem, rotateCWItem};
    mirrorXItem->setData("cmd:key:mirrorX");
    mirrorYItem->setData("cmd:key:mirrorY");
    rotateCCWItem->setData("cmd:key:rotateCCW");
    rotateCWItem->setData("cmd:key:rotateCW");
    connect(edit, &QMenu::aboutToShow, this, [this] {
        enablePaste();
        enableDisableMenuItems();
    });
    enablePaste();

    createDrawMenu();

    QMenu *scopesMenu = menuBar()->addMenu(menuTitle("Scopes", tr("S&copes")));
    auto addScopesItem = [&](const char *name, void (ScopeManager::*fn)()) {
        QAction *a = scopesMenu->addAction(QString::fromStdString(Locale::LS(name)));
        connect(a, &QAction::triggered, this, [this, fn] {
            if (isReadOnly()) {
                alertReadOnly();
                return;
            }
            pushUndo();
            (scopeManager->*fn)();
            scopeManager->deleteUnusedScopeElms();
            needAnalyze();
        });
        return a;
    };
    QAction *stackAllItem = addScopesItem("Stack All", &ScopeManager::stackAll);
    QAction *unstackAllItem = addScopesItem("Unstack All", &ScopeManager::unstackAll);
    QAction *combineAllItem = addScopesItem("Combine All", &ScopeManager::combineAll);
    QAction *separateAllItem = addScopesItem("Separate All", &ScopeManager::separateAll);
    connect(scopesMenu, &QMenu::aboutToShow, this, [this, stackAllItem, unstackAllItem, combineAllItem, separateAllItem] {
        ScopeManager *sm = scopeManager;
        int n = sm->scopeCount;
        stackAllItem->setEnabled(n > 1 && sm->scopes[n - 1]->position > 0);
        unstackAllItem->setEnabled(n > 1 && sm->scopes[n - 1]->position != n - 1);
        combineAllItem->setEnabled(n > 1);
        separateAllItem->setEnabled(n > 0);
    });

    QMenu *simMenu = menuBar()->addMenu(menuTitle("Simulation", tr("&Simulation")));
    runStopAction = simMenu->addAction(menuTitle("Run", tr("&Run")));
    runStopAction->setCheckable(true);
    runStopAction->setChecked(true);
    runStopAction->setShortcut(QKeySequence(Qt::CTRL | Qt::Key_Period));
    connect(runStopAction, &QAction::toggled, this, [this](bool on) { setSimRunning(on); });
    QAction *reset = simMenu->addAction(menuTitle("Reset", tr("Re&set")));
    reset->setShortcut(QKeySequence(Qt::CTRL | Qt::Key_R));
    connect(reset, &QAction::triggered, this, [this] { resetAction(); });

    QMenu *opts = menuBar()->addMenu(menuTitle("Options", tr("&Options")));
    // a checkbox item for flag.  The loader changes some flags, so the check marks are
    // refreshed each time the menu opens.  storageKey saves the setting across sessions.
    std::vector<std::pair<QAction *, bool *>> optToggles;
    auto addToggle = [&](const char *name, bool &flag, const char *storageKey = nullptr,
                         std::function<void()> fn = nullptr) {
        QAction *a = opts->addAction(LSq(name));
        a->setCheckable(true);
        a->setChecked(flag);
        std::string key = storageKey ? storageKey : "";
        connect(a, &QAction::triggered, this, [this, &flag, key, fn](bool on) {
            flag = on;
            if (!key.empty())
                setOptionInStorage(key, on);
            if (fn)
                fn();
            canvas->update();
        });
        optToggles.push_back({a, &flag});
        return a;
    };
    addToggle("Show Current", options.dots);
    addToggle("Show Voltage", options.volts, nullptr, [this] {
        if (options.volts)
            options.power = false;
        setPowerBarEnable();
    });
    addToggle("Show Power", options.power, nullptr, [this] {
        if (options.power)
            options.volts = false;
        setPowerBarEnable();
    });
    addToggle("Show Values", options.showValues);
    addToggle("Small Grid", options.smallGrid, nullptr, [this] { setGrid(); });
    addToggle("Toolbar", toolbarVisible, nullptr, [this] { toolbar->setVisible(toolbarVisible); });
    addToggle("Show Cursor Cross Hairs", options.crossHair, "crossHair");
    addToggle("European Resistors", options.euroResistor, "euroResistors",
              [this] { toolbar->setEuroResistors(options.euroResistor); });
    addToggle("Show Ω Unit", options.showOhm, "showOhm");
    addToggle("IEC Gates", options.euroGates, "euroGates", [this] {
        for (CircuitElm *ce : elmList)
            ce->setPoints();
    });
    addToggle("White Background", options.printable, "whiteBackground", [this] {
        for (int i = 0; i < scopeManager->scopeCount; i++)
            scopeManager->scopes[i]->setRect(scopeManager->scopes[i]->rect);
    });
    // UI theme (menus, sidebar, dialogs); the canvas keeps its own colors (White Background)
    {
        QMenu *themeMenu = opts->addMenu(LSq("UI Theme"));
        QActionGroup *group = new QActionGroup(themeMenu);
        static const std::pair<const char *, const char *> themes[] = {
            {"system", "Follow System"}, {"light", "Light"}, {"dark", "Dark"}};
        std::string cur = Storage::localStorage->getItem("uiTheme").value_or("system");
        for (const auto &[key, label] : themes) {
            QAction *a = themeMenu->addAction(LSq(label));
            a->setCheckable(true);
            a->setChecked(cur == key);
            group->addAction(a);
            std::string k = key;
            connect(a, &QAction::triggered, this, [this, k] { setTheme(k); });
        }
    }
    addToggle("Conventional Current Motion", options.conventionalCurrent, "conventionalCurrent", [this] {
        // change the current color if it hasn't changed from the default
        std::string cc = CircuitElm::currentColor.getHexValue();
        if (cc == "#ffff00" || cc == "#00ffff")
            CircuitElm::currentColor = options.conventionalCurrent ? Color::yellow : Color::cyan;
    });
    addToggle("Disable Editing", options.noEdit);
    connect(opts, &QMenu::aboutToShow, this, [optToggles] {
        for (auto &[a, flag] : optToggles)
            a->setChecked(*flag);
    });
    QAction *shortcutsItem = opts->addAction(LSq("Shortcuts..."));
    connect(shortcutsItem, &QAction::triggered, this, [this] { (new ShortcutsDialog(this))->show(); });
    QAction *otherOpts = opts->addAction(QString::fromStdString(Locale::LS("Other Options...")));
    connect(otherOpts, &QAction::triggered, this, [this] {
        if (!editOptions)
            editOptions = std::make_unique<EditOptions>(this, sim.get());
        doEdit(editOptions.get());
    });

    QMenu *tools = menuBar()->addMenu(menuTitle("Tools", tr("&Tools")));
    QAction *convertWires = tools->addAction(LSq("Convert Wires to Routed Wires"));
    connect(convertWires, &QAction::triggered, this, [this] {
        if (isReadOnly()) {
            alertReadOnly();
            return;
        }
        pushUndo();
        // the converted wires are deleted, so don't leave dangling pointers to them
        mouse.setMouseElm(nullptr);
        WireConverter::convertWires(*this);
        needAnalyze();
        writeRecoveryToStorage();
    });
    QAction *modelMgr = tools->addAction(QString::fromStdString(Locale::LS("Subcircuit/Model Manager...")));
    connect(modelMgr, &QAction::triggered, this, [this] { (new ModelManagerDialog(this))->show(); });
    duplicateMultipleItem = tools->addAction(QString::fromStdString(Locale::LS("Duplicate Multiple...")));
    connect(duplicateMultipleItem, &QAction::triggered, this, [this] {
        if (isReadOnly()) {
            alertReadOnly();
            return;
        }
        showDuplicateMultipleDialog();
    });
    QAction *consoleItem = tools->addAction(QString::fromStdString(Locale::LS("Console")));
    connect(consoleItem, &QAction::triggered, this, [] {
        if (ConsoleDialog::instance())
            ConsoleDialog::instance()->showConsole();
    });

    createCircuitsMenu();
    loadShortcuts();
    CommandPaletteRegistry::buildStatic(this);
}

// "system", "light" or "dark"; remembered in storage
void CirSim::setTheme(const std::string &theme) {
    Storage::localStorage->setItem("uiTheme", theme);
    applyTheme();
}

void CirSim::applyTheme() {
    std::string theme = Storage::localStorage->getItem("uiTheme").value_or("system");
    if (!themeOverride.isEmpty()) {
        theme = themeOverride.toStdString();
        themeOverride.clear();  // (only for the first time)
    }
    QGuiApplication::styleHints()->setColorScheme(theme == "dark"    ? Qt::ColorScheme::Dark
                                                  : theme == "light" ? Qt::ColorScheme::Light
                                                                     : Qt::ColorScheme::Unknown);
}

bool CirSim::isDarkTheme() {
    return QGuiApplication::styleHints()->colorScheme() == Qt::ColorScheme::Dark;
}

void CirSim::showToast(const QString &msg, int ms) {
    if (toastLabel == nullptr) {
        toastLabel = new QLabel(canvas);
        toastLabel->setAttribute(Qt::WA_TransparentForMouseEvents);
        toastLabel->setStyleSheet("QLabel { background: rgba(40, 40, 40, 220); color: white; border-radius: 6px;"
                                  "  padding: 8px 14px; }");
        toastTimer = new QTimer(this);
        toastTimer->setSingleShot(true);
        connect(toastTimer, &QTimer::timeout, toastLabel, &QWidget::hide);
    }
    toastLabel->setText(msg);
    toastLabel->adjustSize();
    toastLabel->move((canvas->width() - toastLabel->width()) / 2, canvas->height() - toastLabel->height() - 30);
    toastLabel->show();
    toastLabel->raise();
    toastTimer->start(ms);
}

// whether "/" opens the command palette (it does unless it's assigned to something else)
bool CirSim::slashOpensPalette() {
    QKeySequence slash("/");
    if (paletteShortcut == slash)
        return true;
    if (runStopShortcut == slash)
        return false;
    for (QAction *a : mainMenuItems)
        if (a->shortcut() == slash)
            return false;
    for (QAction *a : shortcutCommandItems)
        if (a->shortcut() == slash)
            return false;
    return true;
}

void CirSim::openCommandPalette() {
    (new CommandPalette(this))->show();
}

QString CirSim::resourceDir() {
    QString appDir = QCoreApplication::applicationDirPath();
    QStringList candidates = {
        appDir + "/../Resources",  // macOS bundle
        appDir + "/resources",     // Windows/Linux, next to the executable
        appDir + "/../../../../ts/public",  // running from cxx/build without installing
        QDir::currentPath() + "/../ts/public",
    };
    for (const QString &c : candidates)
        if (QFileInfo::exists(c + "/setuplist.txt"))
            return QDir(c).absolutePath();
    return QString();
}

QString CirSim::menuTitle(const char *s, const QString &withMnemonic) {
    std::string t = Locale::LS(s);
    return t == s ? withMnemonic : QString::fromStdString(t);
}

// Ported from circuitjs1.java: circuitjs1.loadLocale()
void CirSim::loadLocale() {
    QString lang = langOverride;
    if (lang.isEmpty()) {
        if (auto stored = Storage::localStorage->getItem("language"))
            lang = QString::fromStdString(*stored);
        else {
            QStringList languages = QLocale::system().uiLanguages();
            lang = languages.isEmpty() ? "en-US" : languages[0];
        }
    }

    SimulationManager::console("got language " + lang.toStdString());

    // check for Taiwan Chinese. Otherwise, strip the region code
    if (lang.toLower() == "zh-tw" || lang.toLower() == "zh-cht" || lang.toLower() == "zh-hant-tw")
        lang = "zh-tw";
    else
        lang = lang.section('-', 0, 0).section('_', 0, 0);

    // locale_en.txt is the base layer: it holds the language-neutral search
    // abbreviations ("gnd", "vcc", "dff"), so they work in every locale.
    // The selected language is loaded on top and overrides entries.
    Locale::localizationMap = readLocaleCatalog("en");
    if (lang == "en")
        return;
    for (auto &kv : readLocaleCatalog(lang))
        Locale::localizationMap[kv.first] = kv.second;
}

// Reads and parses one catalog. A missing file yields an empty map, so a locale
// without a catalog still works.
std::unordered_map<std::string, std::string> CirSim::readLocaleCatalog(const QString &lang) {
    QFile f(resourceDir() + "/locale/locale_" + lang + ".txt");
    if (!f.open(QIODevice::ReadOnly)) {
        SimulationManager::console("Can't read " + f.fileName().toStdString());
        return {};
    }
    std::string data = f.readAll().toStdString();
    // fetch().text() drops a byte order mark
    if (data.rfind("\xEF\xBB\xBF", 0) == 0)
        data.erase(0, 3);
    return Locale::processLocale(data);
}

void CirSim::createCircuitsMenu() {
    QFile f(resourceDir() + "/setuplist.txt");
    if (!f.open(QIODevice::ReadOnly)) {
        SimulationManager::console("Can't load circuit list!");
        return;
    }
    QString text = QString::fromUtf8(f.readAll());
    QMenu *currentMenu = menuBar()->addMenu(menuTitle("Circuits", tr("&Circuits")));
    std::vector<QMenu *> stack{currentMenu};
    QStringList submenuStack{""};  // submenu titles for palette circuit hints

    for (const QString &line : text.split(QRegularExpression("\\r?\\n"))) {
        if (line.isEmpty() || line[0] == '#')
            continue;
        if (line[0] == '+') {
            QString title = QString::fromStdString(Locale::LS(line.mid(1).toStdString()));
            QMenu *sub = currentMenu->addMenu(title);
            currentMenu = sub;
            stack.push_back(currentMenu);
            submenuStack.push_back(title);
        } else if (line[0] == '-') {
            if (stack.size() > 1) {
                stack.pop_back();
                submenuStack.pop_back();
            }
            currentMenu = stack.back();
        } else {
            int sp = line.indexOf(' ');
            if (sp > 0) {
                bool first = line[0] == '>';
                QString file = line.mid(first ? 1 : 0, sp - (first ? 1 : 0));
                QString title = QString::fromStdString(Locale::LS(line.mid(sp + 1).toStdString()));
                QAction *a = currentMenu->addAction(title);
                connect(a, &QAction::triggered, this, [this, file, title] { readSetupFile(file, title); });
                // also searchable from the command palette (query length >= 2)
                CommandPaletteRegistry::registerCircuit(file, title, submenuStack.back(), a);
                if (first && startCircuit.isEmpty()) {
                    startCircuit = file;
                    startLabel = title;
                }
            }
        }
    }
}

void CirSim::readSetupFile(const QString &file, const QString &title) {
    QString path = resourceDir() + "/circuits/" + file;
    if (!maybeSave())
        return;
    pushUndo(true);
    if (!loadFile(path))
        return;
    filePath.clear();  // don't save over the examples
    // offer the same name in Save As
    QString name = QFileInfo(path).fileName();
    suggestedFileName = name == "blank.txt" ? QString() : name;
    setCircuitTitle(title);
    setWindowTitle(title + " - CircuitJS1");
}

void CirSim::loadDefaultCircuit() {
    if (!startCircuit.isEmpty())
        readSetupFile(startCircuit, startLabel);
}

bool CirSim::loadFile(const QString &path) {
    QFile f(path);
    if (!f.open(QIODevice::ReadOnly)) {
        QMessageBox::warning(this, tr("Can't load circuit"), tr("Can't open %1").arg(path));
        return false;
    }
    QByteArray data = f.readAll();
    std::vector<std::string> missing = CircuitLoader::findUnsupported(data.toStdString());
    if (!missing.empty()) {
        std::string m;
        for (const std::string &t : missing)
            m += (m.empty() ? "" : ", ") + t;
        SimulationManager::console("unknown element types: " + m);
    }
    std::string text = data.toStdString();
    if (CircuitLoader::isModelLibrary(text)) {
        // library files just add global models; keep the current circuit and its title
        loader->readCircuit(text);
        return true;
    }
    resetEditingContext();
    readCircuit(text);
    filePath = path;
    suggestedFileName.clear();
    unsavedChanges = false;
    savedDumpPending = true;
    setWindowTitle(QFileInfo(path).fileName() + " - CircuitJS1");
    setCircuitTitle(QFileInfo(path).completeBaseName());
    return true;
}

void CirSim::readCircuit(const std::string &text, int flags) {
    closeEditDialog();
    mouse.clearMouseElm();
    loader->readCircuit(text, flags);
    circuitLoaded(flags);
}

void CirSim::readCircuitFromDoc(const XmlElement *doc) {
    closeEditDialog();
    mouse.clearMouseElm();
    loader->readCircuitFromDoc(doc);
    circuitLoaded(0);
}

void CirSim::circuitLoaded(int flags) {
    for (CircuitElm *ce : elmList)
        ce->setPoints();
    stopMessage.reset();
    stopElm = nullptr;
    simRunning = true;
    if (runStopAction)
        runStopAction->setChecked(true);
    needAnalyze();
    if ((flags & CircuitLoader::RC_NO_CENTER) == 0)
        needCenter = true;
    sidebar->sync();
}

void CirSim::setCircuitTitle(const QString &title) {
    sidebar->setCircuitTitle(title);
}

void CirSim::setPowerBarEnable() {
    sidebar->setPowerBarEnable(options.power);
}

void CirSim::openFile() {
    if (!maybeSave())
        return;
    QString path = QFileDialog::getOpenFileName(this, tr("Open Circuit"), QString(),
                                                tr("Circuits (*.txt *.circuitjs);;All Files (*)"));
    if (path.isEmpty())
        return;
    pushUndo(true);
    loadFile(path);
}

void CirSim::newBlankCircuit() {
    if (!maybeSave())
        return;
    pushUndo(true);
    resetEditingContext();
    readCircuit("");
    filePath.clear();
    suggestedFileName.clear();
    unsavedChanges = false;
    savedDumpPending = true;
    setCircuitTitle(QString());
    setWindowTitle("CircuitJS1");
}

std::string CirSim::dumpCircuit() {
    ModelRegistryBase::clearAllDumpedFlags();
    CircuitXMLSerializer xml(this, sim.get());
    return xml.dumpCircuit();
}

void CirSim::enableUndoRedo(bool undo, bool redo) {
    undoItem->setEnabled(undo);
    redoItem->setEnabled(redo);
    if (toolbar)
        toolbar->enableUndoRedo(undo, redo);
}

std::string CirSim::withoutSliders(const std::string &dump) {
    size_t end = dump.find('>');
    if (end == std::string::npos)
        return dump;
    static const std::regex sliderAttrs(" (ic|cb|pb)=\"[^\"]*\"");
    return std::regex_replace(dump.substr(0, end), sliderAttrs, "") + dump.substr(end);
}

bool CirSim::isModified() {
    // a click pushes an undo item (and so sets unsavedChanges) even if nothing moves,
    // so check whether the circuit itself is different
    return unsavedChanges && dumpCircuitForCompare() != savedDump;
}

bool CirSim::writeFile(const QString &path) {
    QFile f(path);
    if (!f.open(QIODevice::WriteOnly | QIODevice::Truncate)) {
        QMessageBox::warning(this, tr("Can't save circuit"), tr("Can't write %1").arg(path));
        return false;
    }
    f.write(QByteArray::fromStdString(dumpCircuit()));
    if (!f.flush()) {
        QMessageBox::warning(this, tr("Can't save circuit"), tr("Error writing %1").arg(path));
        return false;
    }
    filePath = path;
    unsavedChanges = false;
    savedDump = dumpCircuitForCompare();
    savedDumpPending = false;
    setWindowTitle(QFileInfo(path).fileName() + " - CircuitJS1");
    setCircuitTitle(QFileInfo(path).completeBaseName());
    return true;
}

bool CirSim::save() {
    if (isEditingContext()) {
        alert(Locale::LS("You are editing a subcircuit model.  Save it or go back to the circuit first."));
        return false;
    }
    if (filePath.isEmpty())
        return saveAs();
    return writeFile(filePath);
}

bool CirSim::saveAs() {
    if (isEditingContext()) {
        alert(Locale::LS("You are editing a subcircuit model.  Save it or go back to the circuit first."));
        return false;
    }
    QString name = filePath;
    if (name.isEmpty()) {
        QString title = sidebar->circuitTitle();
        name = QStandardPaths::writableLocation(QStandardPaths::DocumentsLocation) + "/" +
               (!suggestedFileName.isEmpty() ? suggestedFileName : (title.isEmpty() ? QString("circuit") : title) + ".txt");
    }
    QString path = QFileDialog::getSaveFileName(this, tr("Save Circuit"), name,
                                                tr("Circuits (*.txt *.circuitjs);;All Files (*)"));
    if (path.isEmpty())
        return false;
    return writeFile(path);
}

bool CirSim::maybeSave() {
    // (Save would write the model's circuit over the file, so don't offer it)
    if (isEditingContext())
        return confirm(Locale::LS("You are editing subcircuit model ") + getEditingModelName().value_or("") +
                       Locale::LS(".  Discard your changes to it and to the circuit?"));
    if (!isModified())
        return true;
    QMessageBox box(this);
    box.setIcon(QMessageBox::Warning);
    box.setText(tr("Do you want to save the changes to this circuit?"));
    box.setInformativeText(tr("Your changes will be lost if you don't save them."));
    box.setStandardButtons(QMessageBox::Save | QMessageBox::Discard | QMessageBox::Cancel);
    box.setDefaultButton(QMessageBox::Save);
    int r = box.exec();
    if (r == QMessageBox::Save)
        return save();
    return r == QMessageBox::Discard;
}

void CirSim::closeEvent(QCloseEvent *e) {
    if (maybeSave())
        e->accept();
    else
        e->ignore();
}

void CirSim::needAnalyze() {
    analyzeFlag = true;
    canvas->update();
    enableDisableMenuItems();
}

// a LinkElm was clicked.  New Tab and Same Tab open the URL in the browser (a relative path is a
// file in the resources); Load Circuit loads a local file as a circuit here, and Undo goes back
void CirSim::followLink(const std::string &url, int opens, const std::string &title) {
    QString u = QString::fromStdString(url);
    bool https = u.startsWith("https:", Qt::CaseInsensitive);
    QString local;
    if (!https) {
        // relative to the resources, or to the example circuits
        for (const QString &dir : {resourceDir(), resourceDir() + "/circuits"}) {
            QString p = QDir(dir).filePath(u);
            if (QFileInfo::exists(p)) {
                local = QDir::cleanPath(p);
                break;
            }
        }
        if (local.isEmpty()) {
            alert(Locale::LS("Can't find ") + url);
            return;
        }
    }
    if (opens != LinkElm::OPEN_LOAD_CIRCUIT || https) {
        QDesktopServices::openUrl(https ? QUrl(u) : QUrl::fromLocalFile(local));
        return;
    }
    if (!maybeSave())
        return;
    pushUndo(true);
    if (!loadFile(local))
        return;
    filePath.clear();  // don't save over the examples
    suggestedFileName = QFileInfo(local).fileName();
    QString t = QString::fromStdString(title);
    setCircuitTitle(t);
    setWindowTitle(t + " - CircuitJS1");
}

Graphics *CirSim::measureGraphics() {
    static QImage image(1, 1, QImage::Format_ARGB32_Premultiplied);
    static QPainter painter(&image);
    static QtGraphics g(painter);
    return &g;
}

void CirSim::repaint() {
    canvas->update();
}

void CirSim::setSimRunning(bool s) {
    if (s) {
        if (stopMessage)
            return;
        simRunning = true;
        timer.start(16);
    } else {
        simRunning = false;
        timer.stop();
        canvas->update();
    }
    if (runStopAction && runStopAction->isChecked() != simRunning)
        runStopAction->setChecked(simRunning);
    if (sidebar)
        sidebar->setSimRunning(simRunning);
}

TestManager *CirSim::getTestManager() {
    if (!testManager)
        testManager = std::make_unique<TestManager>(this, sim.get());
    return testManager.get();
}

void CirSim::addTestButtons() {
    sidebar->addTestButtons();
}

void CirSim::startTestRecording() {
    getTestManager()->startRecording();
}

void CirSim::stopTestRecording() {
    if (!testManager)
        return;
    std::optional<std::string> dump = testManager->stopRecording();
    if (!dump)
        return;
    QString name = filePath.isEmpty() ? "circuitjs-" + QDateTime::currentDateTime().toString("yyyyMMdd-HHmmss") + ".txt"
                                      : QFileInfo(filePath).fileName();
    saveFile(std::vector<unsigned char>(dump->begin(), dump->end()), name.toStdString());
}

void CirSim::cancelTestRecording() {
    if (testManager)
        testManager->cancelRecording();
}

void CirSim::setColors() {
    std::optional<std::string> positiveColor, negativeColor, neutralColor, selectColor, currentColor;
    if (Storage *stor = Storage::localStorage) {
        positiveColor = stor->getItem("positiveColor");
        negativeColor = stor->getItem("negativeColor");
        neutralColor = stor->getItem("neutralColor");
        selectColor = stor->getItem("selectColor");
        currentColor = stor->getItem("currentColor");
    }
    auto decode = [](const std::string &s) {
        return Color(QUrl::fromPercentEncoding(QByteArray::fromStdString(s)).toStdString());
    };

    if (positiveColor)
        CircuitElm::positiveColor = decode(*positiveColor);
    else if (getOptionFromStorage("alternativeColor", false))
        CircuitElm::positiveColor = Color::blue;
    else
        CircuitElm::positiveColor = Color::green;

    if (negativeColor)
        CircuitElm::negativeColor = decode(*negativeColor);
    else
        CircuitElm::negativeColor = Color::red;

    if (neutralColor)
        CircuitElm::neutralColor = decode(*neutralColor);
    else
        CircuitElm::neutralColor = Color::gray;

    if (selectColor)
        CircuitElm::selectColor = decode(*selectColor);
    else
        CircuitElm::selectColor = Color::cyan;

    if (currentColor)
        CircuitElm::currentColor = decode(*currentColor);
    else
        CircuitElm::currentColor = options.conventionalCurrent ? Color::yellow : Color::cyan;

    CircuitElm::setColorScale();
}

void CirSim::setWheelSensitivity() {
    mouse.wheelSensitivity = 1;
    if (Storage::localStorage == nullptr)
        return;
    std::optional<std::string> s = Storage::localStorage->getItem("wheelSensitivity");
    if (!s)
        return;
    try {
        mouse.wheelSensitivity = parseFloatStrict(*s);
    } catch (std::exception &) {
    }
}

void CirSim::setOptionInStorage(const std::string &key, bool val) {
    if (Storage::localStorage)
        Storage::localStorage->setItem(key, val ? "true" : "false");
}

void CirSim::loadOptions() {
    QString lang = QLocale::system().name();  // like "en_US"
    bool inUSorCanada = lang.endsWith("_US") || lang.endsWith("_CA");
    options.euroResistor = getOptionFromStorage("euroResistors", !inUSorCanada);
    options.euroGates = getOptionFromStorage("euroGates", lang.startsWith("de"));
    options.showOhm = getOptionFromStorage("showOhm", false);
    options.printable = getOptionFromStorage("whiteBackground", false);
    options.conventionalCurrent = getOptionFromStorage("conventionalCurrent", true);
    options.mouseWheelEdit = getOptionFromStorage("mouseWheelEdit", false);
    options.crossHair = getOptionFromStorage("crossHair", false);
    showPropsOnCreate = getOptionFromStorage("showPropsOnCreate", false);
    showPropsOnClick = getOptionFromStorage("showPropsOnClick", true);
}

void CirSim::alertReadOnly() {
    alert(Locale::LS(options.noEdit ? "Editing is disabled." : "Editing is disabled while viewing a subcircuit."));
}

bool CirSim::canEditProperties(CircuitElm *elm) {
    if (!isReadOnly())
        return true;
    return isViewingSubcircuit() && !options.noEdit && EditDialog::hasStateFields(elm);
}

bool CirSim::getOptionFromStorage(const std::string &key, bool val) {
    if (Storage::localStorage == nullptr)
        return val;
    std::optional<std::string> s = Storage::localStorage->getItem(key);
    if (!s)
        return val;
    return *s == "true";
}

void CirSim::setCircuitArea() {
    canvasWidth = canvas->width();
    canvasHeight = canvas->height();
    double h;
    if (scopeManager->scopeCount == 0)
        h = 0;
    else
        h = std::round(canvasHeight * scopeManager->scopeHeightFraction);
    circuitArea = Rectangle(0, 0, canvasWidth, canvasHeight - h);
}

void CirSim::centerCircuit() {
    std::optional<Rectangle> bounds = getCircuitBounds();
    setCircuitArea();

    double scale = 1;
    double cheight = circuitArea.height;

    if (scopeManager->scopeCount == 0 && circuitArea.width < 800)
        cheight -= std::round(cheight * scopeManager->scopeHeightFraction);

    if (bounds)
        scale = std::min(circuitArea.width / (bounds->width + 140), cheight / (bounds->height + 100));
    scale = std::min(scale, 1.5);

    transform[0] = transform[3] = scale;
    transform[1] = transform[2] = transform[4] = transform[5] = 0;
    if (bounds) {
        transform[4] = (circuitArea.width - bounds->width * scale) / 2 - bounds->x * scale;
        transform[5] = (cheight - bounds->height * scale) / 2 - bounds->y * scale;
    }
}

bool CirSim::runningTest() const {
    return testManager && testManager->testRunning && !testManager->recording;
}

// analyze the circuit if it changed and run a batch of time steps (if run): what each frame
// does before drawing
void CirSim::runBatch(PerfMonitor *perfmon, bool run) {
    auto start = [&](const char *name) { if (perfmon) perfmon->startContext(name); };
    auto stop = [&] { if (perfmon) perfmon->stopContext(); };
    bool didAnalyze = analyzeFlag;
    if (analyzeFlag || dcAnalysisFlag) {
        start("analyzeCircuit()");
        sim->analyzeCircuit();
        analyzeFlag = false;
        stop();
    }

    bool stampViewed = stampViewedList && didAnalyze;
    if (didAnalyze)
        stampViewedList = false;
    if (sim->needsStamp && (simRunning || stampViewed)) {
        start("stampCircuit()");
        try {
            sim->preStampAndStampCircuit();
        } catch (std::exception &e) {
            sim->stop("Exception in stampCircuit()", nullptr);
            SimulationManager::console(std::string("Exception in stampCircuit: ") + e.what());
            if (testManager)
                testManager->addError(std::string("exception in stampCircuit: ") + e.what());
        }
        stop();
    }

    scopeManager->setupScopes();

    if (simRunning && run) {
        start("runCircuit()");
        try {
            sim->runCircuit(didAnalyze);
        } catch (std::exception &e) {
            SimulationManager::console(std::string("exception in runCircuit ") + e.what());
            if (testManager)
                testManager->addError(std::string("exception in runCircuit: ") + e.what());
        }
        stop();
    }
}

// While a test runs, each timer tick runs batches of time steps, each as it would be in a
// frame of its own (switch events and the end of the test take effect at the next batch's
// analyze), for most of a frame's time, and then draws.  So the results are the same as
// with one batch a frame, but tests run as fast as the machine allows, and keep running
// when the window isn't drawn (macOS doesn't paint a hidden or covered window).
void CirSim::runTestBatches() {
    auto start = std::chrono::steady_clock::now();
    setCircuitArea();
    while (runningTest() && simRunning) {
        runBatch(nullptr, true);
        if (std::chrono::steady_clock::now() - start > std::chrono::milliseconds(14))
            break;
    }
    if (testManager->headless)
        testManager->checkStalled();
    // the end of a test
    if (testManager->hasPending())
        QTimer::singleShot(0, this, [this] { testManager->runPending(); });
}

void CirSim::updateCircuit(QPainter &painter) {
    PerfMonitor perfmon;
    perfmon.startContext("updateCircuit()");

    setCircuitArea();
    if (needCenter) {
        // needs bounding boxes, which elements compute when drawn; the first frame's
        // centering uses the x/y extents, and we redo it after one draw
        centerCircuit();
    }

    // analyze and run a batch of time steps.  While a test runs, the timer runs them instead
    // (see runTestBatches()), but a circuit loaded since must still be analyzed to draw it
    runBatch(&perfmon, !runningTest());

    CircuitElm *stopHighlightElm = stopElm;
    if (stopHighlightElm != nullptr && stopHighlightElm != CircuitElm::mouseElmRef)
        stopHighlightElm->setMouseElm(true);

    QtGraphics g(painter);

    if (options.printable) {
        CircuitElm::whiteColor = Color::black;
        CircuitElm::lightGrayColor = Color::black;
        g.setColor(Color::white);
    } else {
        CircuitElm::whiteColor = Color::white;
        CircuitElm::lightGrayColor = Color::lightGray;
        g.setColor(Color::black);
    }
    g.fillRect(0, 0, canvas->width(), canvas->height());

    if (options.noEdit) {
        // draw a lock
        g.save();
        g.setColor(Color(209, 75, 75));
        g.setLineWidth(3);
        g.fillRect(20, 30, 30, 20);
        g.beginPath();
        g.moveTo(25, 30);
        g.lineTo(25, 26);
        g.arc(35, 26, 10, -3.1415, 0);
        g.lineTo(45, 30);
        g.stroke();
        g.restore();
    }

    double sysTime = currentTimeMillis();
    if (simRunning) {
        if (lastTime != 0) {
            double inc = sysTime - lastTime;
            double c = currentBarValue;
            c = jsmath::exp(c / 3.5 - 14.2);
            CircuitElm::currentMult = 1.7 * inc * c;
            if (!options.conventionalCurrent)
                CircuitElm::currentMult = -CircuitElm::currentMult;
        }
        lastTime = sysTime;
    } else {
        lastTime = 0;
    }

    speedMeter.update(simRunning, sysTime, sim->t, jsNumberToString(sim->getStepRate()) + " " + jsNumberToString(sim->maxTimeStep),
                      sim->getStepRate() * sim->maxTimeStep);
    for (AudioOutputElm *ce : sim->getAudioOutputs())
        ce->updateLive(sim->getSpeedBarStepRate() * sim->maxTimeStep, speedMeter.speed);

    if (sysTime - secTime >= 1000) {
        framerate = frames;
        steprate = steps - lastSteps;
        lastSteps = steps;
        frames = 0;
        secTime = sysTime;
    }

    CircuitElm::powerMult = jsmath::exp(powerBarValue / 4.762 - 7);

    perfmon.startContext("graphics");

    g.setFont(CircuitElm::unitsFont);
    g.setLineCap(Graphics::CAP_ROUND);
    g.setColor(Color::white);

    g.setTransform(transform[0], 0, 0, transform[3], transform[4], transform[5]);

    // Find the scope cursor before drawing anything, since scope elements are drawn along with
    // the circuit.  If it were left from the last frame, its time could be relative to an
    // older trigger sweep, so a triggered scope element under the mouse would lose it on
    // every new sweep and flicker.
    selectScopeCursor();

    perfmon.startContext("elm.draw()");
    for (CircuitElm *ce : *uiElmList) {
        if (options.power)
            g.setColor(Color::gray);
        try {
            ce->draw(g);
        } catch (std::exception &e) {
            SimulationManager::console(std::string("exception in elm.draw() ") + e.what());
        }
    }

    // draw stopHighlightElm on top of everything else so it's always visible
    if (stopHighlightElm != nullptr)
        stopHighlightElm->draw(g);
    perfmon.stopContext();

    if (mouseMode != MODE_DRAG_ROW && mouseMode != MODE_DRAG_COLUMN) {
        for (const Point &p : postDrawList)
            CircuitElm::drawPost(g, p);
    }

    int tmm = mouse.tempMouseMode;
    if (tmm == MODE_DRAG_ROW || tmm == MODE_DRAG_COLUMN || tmm == MODE_DRAG_POST || tmm == MODE_DRAG_SELECTED) {
        for (CircuitElm *ce : *uiElmList) {
            // boxes and lines only show their dots while they're the ones being moved
            if (ce->isShapeElm() && ce != mouse.getMouseElm() && !ce->isSelected())
                continue;
            if (ce != mouse.getMouseElm() || tmm != MODE_DRAG_POST) {
                g.setColor(Color::gray);
                g.fillOval(ce->x - 3, ce->y - 3, 7, 7);
                g.fillOval(ce->x2 - 3, ce->y2 - 3, 7, 7);
            } else {
                ce->drawHandles(g, CircuitElm::selectColor);
            }
        }
    }

    if (mouseMode == MODE_SELECT_POSTS) {
        // show every post, and highlight the selected ones
        g.setColor(Color::gray);
        for (CircuitElm *ce : *uiElmList) {
            int n = ce->getPostCount();
            for (int i = 0; i < n; i++) {
                Point p = ce->getPost(i);
                g.fillOval(p.x - 3, p.y - 3, 7, 7);
            }
        }
        g.setColor(CircuitElm::selectColor);
        for (const auto &k : mouse.postSelLocs)
            g.fillOval(k.first - 4, k.second - 4, 9, 9);
        // outline moving elements that have no posts to show (text, boxes, ...)
        for (CircuitElm *ce : mouse.postSelRigid) {
            if (ce->getPostCount() == 0) {
                const Rectangle &bb = ce->boundingBox;
                g.drawRect(bb.x, bb.y, bb.width, bb.height);
            }
        }
    }

    if (tmm == MODE_SELECT && mouse.getMouseElm() != nullptr) {
        mouse.getMouseElm()->drawHandles(g, CircuitElm::selectColor);
        if (mouse.getMouseElm()->isRoutedWireElm() && mouse.mouseCursorX >= 0) {
            RoutedWireElm *rw = static_cast<RoutedWireElm *>(mouse.getMouseElm());
            int gx = mouse.inverseTransformX(mouse.mouseCursorX);
            int gy = mouse.inverseTransformY(mouse.mouseCursorY);
            std::optional<Point> sp = rw->getSnapPointOnWire(gx, gy);
            if (sp) {
                g.setColor(CircuitElm::selectColor);
                g.fillOval(sp->x - 4, sp->y - 4, 9, 9);
            }
        }
    }

    if (dragElm != nullptr && (dragElm->x != dragElm->x2 || dragElm->y != dragElm->y2)) {
        dragElm->draw(g);
        dragElm->drawHandles(g, CircuitElm::selectColor);
    }

    for (const Point &cn : badConnectionList) {
        g.setColor(Color::red);
        g.fillOval(cn.x - 3, cn.y - 3, 7, 7);
    }

    if (mouse.selectedArea) {
        g.setColor(CircuitElm::selectColor);
        g.drawRect(mouse.selectedArea->x, mouse.selectedArea->y, mouse.selectedArea->width, mouse.selectedArea->height);
    }

    if (options.crossHair && mouse.mouseCursorX >= 0 && mouse.mouseCursorX <= circuitArea.width &&
        mouse.mouseCursorY <= circuitArea.height) {
        g.setColor(Color::gray);
        int x = snapGrid(mouse.inverseTransformX(mouse.mouseCursorX));
        int y = snapGrid(mouse.inverseTransformY(mouse.mouseCursorY));
        g.drawLine(x, mouse.inverseTransformY(0), x, mouse.inverseTransformY(circuitArea.height));
        g.drawLine(mouse.inverseTransformX(0), y, mouse.inverseTransformX(circuitArea.width), y);
    }

    g.setTransform(1, 0, 0, 1, 0, 0);
    perfmon.startContext("drawBottomArea()");
    drawBottomArea(g);
    mouse.scopeDragger.draw(g);
    perfmon.stopContext();

    perfmon.stopContext(); // graphics

    if (stopHighlightElm != nullptr && stopHighlightElm != CircuitElm::mouseElmRef)
        stopHighlightElm->setMouseElm(false);

    frames++;

    if (dcAnalysisFlag) {
        dcAnalysisFlag = false;
        analyzeFlag = true;
    }
    lastFrameTime = lastTime;

    perfmon.stopContext(); // updateCircuit

    if (developerMode) {
        double height = 15;
        const double increment = 15;
        g.setColor(CircuitElm::whiteColor);
        g.drawString("Framerate: " + CircuitElm::showFormat.format(framerate), 10, height);
        g.drawString("Steprate: " + CircuitElm::showFormat.format(steprate), 10, height += increment);
        g.drawString("Steprate/iter: " + CircuitElm::showFormat.format(steprate / getIterCount()), 10, height += increment);
        g.drawString("iterc: " + CircuitElm::showFormat.format(getIterCount()), 10, height += increment);
        g.drawString("Frames: " + std::to_string(frames), 10, height += increment);

        if (mouse.mouseCursorX >= 0) {
            int cx = mouse.inverseTransformX(mouse.mouseCursorX);
            int cy = mouse.inverseTransformY(mouse.mouseCursorY);
            g.drawString("Mouse: (" + std::to_string(cx) + ", " + std::to_string(cy) + ")", 10, height += increment);
        }

        height += (increment * 2);

        std::string perfmonResult = perfmon.buildString();
        size_t start = 0;
        for (int x = 0; start < perfmonResult.size(); x++) {
            size_t nl = perfmonResult.find('\n', start);
            g.drawString(perfmonResult.substr(start, nl - start), 10, height + (increment * x));
            start = nl + 1;
        }
    }

    if (needCenter) {
        needCenter = false;
        centerCircuit();
        canvas->update();
    }

    if (savedDumpPending) {
        savedDumpPending = false;
        savedDump = dumpCircuitForCompare();
    }

    if (screenshotFrames > 0 && --screenshotFrames == 0) {
        QTimer::singleShot(0, this, [this] {
            grab().save(screenshotPath);
            QApplication::quit();
        });
    }
}

void CirSim::scheduleScreenshot(const QString &path, int frameCount) {
    screenshotPath = path;
    screenshotFrames = frameCount;
}

// Set the scope cursor (time and selected plot) from the mouse position over a scope, if any
void CirSim::selectScopeCursor() {
    Scope::clearCursorInfo();
    // while dragging the splitter, the mouse sits on the top edge of the scopes;
    // don't treat that as hovering over a plot
    if (mouse.tempMouseMode == SimApp::MODE_DRAG_SPLITTER)
        return;
    // same when moving a scope over the others
    if (mouse.scopeDragger.isActive())
        return;
    int ct = stopMessage ? 0 : scopeManager->scopeCount;
    for (int i = 0; i != ct; i++)
        scopeManager->scopes[i]->selectScope(mouse.mouseCursorX, mouse.mouseCursorY);
    for (CircuitElm *ce : scopeElmArr)
        static_cast<ScopeElm *>(ce)->selectScope(mouse.mouseCursorX, mouse.mouseCursorY);
}

void CirSim::drawBottomArea(Graphics &g) {
    timeStepRect.reset();
    double leftX = 0;
    double h = 0;
    if (!stopMessage && scopeManager->scopeCount == 0) {
        leftX = std::max(canvasWidth - (double) infoWidth, 0.0);
        double h0 = std::round(canvasHeight * scopeManager->scopeHeightFraction);
        h = (mouse.getMouseElm() == nullptr) ? 70 : h0;
    }
    if (stopMessage && circuitArea.height > canvasHeight - 30)
        h = 30;
    g.setColor(options.printable ? "#eee" : "#111");
    g.fillRect(leftX, circuitArea.height - h, circuitArea.width, canvasHeight - circuitArea.height + h);
    g.setFont(CircuitElm::unitsFont);
    int ct = scopeManager->scopeCount;
    if (stopMessage)
        ct = 0;
    for (int i = 0; i != ct; i++)
        scopeManager->scopes[i]->draw(g);
    if (mouse.mouseWasOverSplitter) {
        g.setColor(CircuitElm::selectColor);
        g.setLineWidth(4.0);
        g.drawLine(0, circuitArea.height - 2, circuitArea.width, circuitArea.height - 2);
        g.setLineWidth(1.0);
    }
    g.setColor(CircuitElm::whiteColor);

    if (stopMessage) {
        g.drawString(*stopMessage, 10, canvasHeight - 10);
        return;
    }
    std::vector<std::string> info(10);
    int timeStepLine = -1;
    if (mouse.getMouseElm() != nullptr) {
        if (mouse.mousePost == -1) {
            mouse.getMouseElm()->getInfo(info);
            info[0] = Locale::LS(info[0]);
            if (!info[1].empty())
                info[1] = Locale::LS(info[1]);

            if (developerMode) {
                // show node numbers for debugging
                int ni;
                for (ni = 0; !info[ni].empty() && ni < (int) info.size() - 1; ni++)
                    ;
                std::string nodeStr = "nodes:";
                CircuitElm *me = mouse.getMouseElm();
                for (int nn = 0; nn < me->getNodeCount(); nn++)
                    if (me->getNode(nn))
                        nodeStr += " " + std::to_string(me->getNode(nn)->index);
                info[ni] = nodeStr;
            }
        } else {
            info[0] = "V = " + CircuitElm::getUnitText(mouse.getMouseElm()->getPostVoltage(mouse.mousePost), "V");
        }
    } else {
        info[0] = "t = " + CircuitElm::getTimeText(sim->t);
        // show the measured speed compared to real time, if it's not much slower, or if it's
        // as fast as it can go, so turning up the speed won't help
        // (two digits, since it varies a little from one update to the next)
        double speed = speedMeter.speed;
        bool maxed = speedMeter.maxed;
        if (speed >= 0.1 || maxed)
            info[0] += " (" + (speed < 0.01 ? "<0.01" : CircuitElm::showFormat.format(QString::number(speed, 'g', 2).toDouble())) +
                       (maxed ? "x max)" : "x)");
        timeStepLine = 1;
        info[1] = Locale::LS("time step = ") + CircuitElm::getTimeText(sim->timeStep);
    }
    if (hintType != -1) {
        int i;
        for (i = 0; i < (int) info.size() && !info[i].empty(); i++)
            ;
        std::string s = getHint();
        if (s.empty())
            hintType = -1;
        else if (i < (int) info.size())
            info[i] = s;
    }
    double x = leftX + 5;
    if (ct != 0)
        x = scopeManager->scopes[ct - 1]->rightEdge() + 20;

    int i;
    for (i = 0; i < (int) info.size() && !info[i].empty(); i++)
        ;
    int badnodes = (int) badConnectionList.size();
    if (badnodes > 0 && i < (int) info.size())
        info[i++] = std::to_string(badnodes) + (badnodes == 1 ? Locale::LS(" bad connection") : Locale::LS(" bad connections"));
    if (railsWithoutGround && i < (int) info.size())
        info[i++] = Locale::LS("no ground node!");

    double ybase = circuitArea.height - h;
    for (i = 0; i < (int) info.size() && !info[i].empty(); i++)
        g.drawString(info[i], x, ybase + 15 * (i + 1));
    if (timeStepLine >= 0)
        timeStepRect = Rectangle(x, ybase + 15 * timeStepLine + 3, std::ceil(g.measureWidth(info[timeStepLine])), 15);
}

std::string CirSim::getHint() {
    CircuitElm *c1 = getElm(hintItem1);
    CircuitElm *c2 = getElm(hintItem2);
    if (c1 == nullptr || c2 == nullptr)
        return "";
    if (hintType == HINT_LC) {
        if (!c1->isInductorElm() || !c2->isCapacitorElm())
            return "";
        double l = static_cast<InductorElm *>(c1)->getInductance();
        double c = static_cast<CapacitorElm *>(c2)->getCapacitance();
        return Locale::LS("res.f = ") + CircuitElm::getUnitText(1 / (2 * M_PI * std::sqrt(l * c)), "Hz");
    }
    if (hintType == HINT_RC || hintType == HINT_3DB_C || hintType == HINT_TWINT) {
        if (!c1->isResistorElm() || !c2->isCapacitorElm())
            return "";
        double rc = static_cast<ResistorElm *>(c1)->getResistance() * static_cast<CapacitorElm *>(c2)->getCapacitance();
        if (hintType == HINT_RC)
            return "RC = " + CircuitElm::getUnitText(rc, "s");
        return Locale::LS(hintType == HINT_3DB_C ? "f.3db = " : "fc = ") +
            CircuitElm::getUnitText(1 / (2 * M_PI * rc), "Hz");
    }
    if (hintType == HINT_3DB_L) {
        if (!c1->isResistorElm() || !c2->isInductorElm())
            return "";
        double r = static_cast<ResistorElm *>(c1)->getResistance();
        double l = static_cast<InductorElm *>(c2)->getInductance();
        return Locale::LS("f.3db = ") + CircuitElm::getUnitText(r / (2 * M_PI * l), "Hz");
    }
    return "";
}

void CirSim::handleKey(QKeyEvent *e) {
    int key = e->key();
    if (key == Qt::Key_Escape && mouse.cancelScopeDrag())
        return;
    Qt::KeyboardModifiers mods = e->modifiers() & ~Qt::KeypadModifier;
    if (key == Qt::Key_Shift) {
        if (!e->isAutoRepeat()) {
            mouse.shiftChanged(true);
            qint64 now = QDateTime::currentMSecsSinceEpoch();
            // Second Shift tap within 400 ms of the first, with nothing else pressed in
            // between, opens the palette (but not while dragging, when Shift does other things).
            if (lastShiftKeyUpMs > 0 && now - lastShiftKeyUpMs < 400 && !keyPressedSinceShiftUp &&
                !mouse.isDragging()) {
                openCommandPalette();
                lastShiftKeyUpMs = 0;
            }
            shiftUsedWithOther = false;
        }
    }
    // "/" opens the palette too, unless it's assigned to something else.  (If it's the
    // palette's own shortcut, the menu item gets it first.)
    if (e->text() == "/" && !(mods & (Qt::ControlModifier | Qt::MetaModifier | Qt::AltModifier)) &&
        slashOpensPalette()) {
        openCommandPalette();
        return;
    }
    if (isReadOnly())
        return;
    if (key == Qt::Key_Backspace || key == Qt::Key_Delete) {
        pushUndo();
        doDelete();
        return;
    }
    if (key == Qt::Key_Escape) {
        setMouseMode("Select");
        return;
    }
    if (key == Qt::Key_Left || key == Qt::Key_Right || key == Qt::Key_Up || key == Qt::Key_Down) {
        int ddx = 0, ddy = 0;
        if (key == Qt::Key_Left) ddx = -gridSize;
        if (key == Qt::Key_Right) ddx = gridSize;
        if (key == Qt::Key_Up) ddy = -gridSize;
        if (key == Qt::Key_Down) ddy = gridSize;
        bool moved = false;
        for (CircuitElm *ce : *uiElmList)
            if (ce->isSelected()) {
                if (!moved)
                    pushUndo();
                ce->move(ddx, ddy);
                moved = true;
            }
        if (moved)
            needAnalyze();
        return;
    }
    if (mods & (Qt::ControlModifier | Qt::MetaModifier | Qt::AltModifier))
        return;
    // check if any switches have a keyboard shortcut matching this key
    // (space is included so it can be assigned as a shortcut too; it falls back to the
    // temporary-select-mode behavior below if unassigned)
    QString keyStr = switchKeyStr(e);
    if (!keyStr.isEmpty()) {
        bool toggled = false;
        if (!e->isAutoRepeat()) {
            std::string ks = keyStr.toStdString();
            for (CircuitElm *ce : elmList) {
                SwitchElm *se = dynamic_cast<SwitchElm *>(ce);
                if (se != nullptr && se->keyShortcut && *se->keyShortcut == ks) {
                    se->toggle();
                    if (se->toggleNeedsAnalyze())
                        needAnalyze();
                    toggled = true;
                }
            }
        }
        if (toggled || isSwitchKey(e)) {
            repaint();
            return;
        }
    }
    // element shortcuts are menu item shortcuts, so they don't get here
    QString text = e->text();
    if (text.size() == 1) {
        int cc = text[0].unicode();
        if (cc == ' ') {
            setMouseMode("Select");
            return;
        }
    }
}

bool CirSim::eventFilter(QObject *obj, QEvent *e) {
    // (keys that are menu shortcuts never reach handleKey(), so watch for them here; a
    // shortcut key gets a ShortcutOverride event even if it never gets a KeyPress)
    QEvent::Type t = e->type();
    // (a mouse button pressed or the wheel turned during or between Shift taps means they're
    // not a double tap, so shift-wheel zooming twice doesn't open the palette)
    bool other = t == QEvent::MouseButtonPress || t == QEvent::TouchBegin || t == QEvent::Wheel;
    if (t == QEvent::KeyPress || t == QEvent::ShortcutOverride) {
        QKeyEvent *ke = static_cast<QKeyEvent *>(e);
        other = ke->key() != Qt::Key_Shift && !ke->isAutoRepeat();
    }
    if (other) {
        shiftUsedWithOther = true;
        keyPressedSinceShiftUp = true;
    }
    return QMainWindow::eventFilter(obj, e);
}

void CirSim::focusCanvas() {
    canvas->setFocus();
}

void CirSim::passKeyToCircuit(QKeyEvent *e) {
    activateWindow();
    canvas->setFocus();
    QKeySequence k(QKeyCombination(e->modifiers() & ~Qt::KeypadModifier, (Qt::Key) e->key()));
    QAction *a = findToolShortcut(k);
    if (a == nullptr)
        for (QAction *b : findChildren<QAction *>())
            if (b->isEnabled() && b->shortcuts().contains(k)) {
                a = b;
                break;
            }
    if (a != nullptr) {
        a->trigger();
        return;
    }
    handleKey(e);
}

void CirSim::handleKeyRelease(QKeyEvent *e) {
    if (e->key() == Qt::Key_Shift && !e->isAutoRepeat()) {
        mouse.shiftChanged(false);
        // (if Shift was used with something else, or while dragging, this wasn't a tap)
        lastShiftKeyUpMs = shiftUsedWithOther || mouse.isDragging() ? 0 : QDateTime::currentMSecsSinceEpoch();
        keyPressedSinceShiftUp = false;
    }
    if (e->isAutoRepeat() || isReadOnly())
        return;

    // handle momentary switches with keyboard shortcuts
    QString keyStr = switchKeyStr(e);
    if (keyStr.isEmpty())
        return;
    std::string ks = keyStr.toStdString();
    bool released = false;
    for (CircuitElm *ce : elmList) {
        SwitchElm *se = dynamic_cast<SwitchElm *>(ce);
        if (se != nullptr && se->momentary && se->keyShortcut && *se->keyShortcut == ks) {
            se->mouseUp();
            released = true;
        }
    }
    if (released) {
        mouse.heldSwitchElm = nullptr;
        needAnalyze();
        repaint();
    }
}

QString CirSim::switchKeyStr(QKeyEvent *e) {
    if (e->modifiers() & (Qt::ControlModifier | Qt::MetaModifier | Qt::AltModifier))
        return "";
    QString text = e->text();
    if (text.size() == 1 && text[0].unicode() >= 32 && text[0].unicode() < 127)
        return text.toLower();
    // key releases may come without text
    int key = e->key();
    if ((key >= Qt::Key_A && key <= Qt::Key_Z) || (key >= Qt::Key_0 && key <= Qt::Key_9) || key == Qt::Key_Space)
        return QString(QChar(key)).toLower();
    return "";
}

bool CirSim::isSwitchKey(QKeyEvent *e) {
    if (isReadOnly())
        return false;
    QString keyStr = switchKeyStr(e);
    if (keyStr.isEmpty())
        return false;
    std::string ks = keyStr.toStdString();
    for (CircuitElm *ce : elmList) {
        SwitchElm *se = dynamic_cast<SwitchElm *>(ce);
        if (se != nullptr && se->keyShortcut && *se->keyShortcut == ks)
            return true;
    }
    return false;
}

void CirSim::doDelete(CircuitElm *menuElm) {
    bool hasDeleted = false;
    for (int i = (int) elmList.size() - 1; i >= 0; i--) {
        CircuitElm *ce = elmList[i];
        // include menuElm: mouseElm is cleared once the mouse leaves the canvas to reach the context menu
        if (ce->isSelected() || ce->isMouseElm() || ce == menuElm) {
            if (ce->isMouseElm())
                mouse.setMouseElm(nullptr);
            if (stopElm == ce)
                stopElm = nullptr;
            elmList.erase(elmList.begin() + i);
            addToFreeList(ce);
            hasDeleted = true;
        }
    }
    if (hasDeleted) {
        scopeManager->deleteUnusedScopeElms();
        needAnalyze();
        writeRecoveryToStorage();
    }
}

void CirSim::doEdit(Editable *e) {
    mouse.clearSelection();
    // put the box behind everything (largest first), so a fill opacity set in the
    // dialog shows correctly.  Only here and when boxes are created, not on load, so
    // old circuits keep their element order (tests refer to elements by position)
    if (CircuitElm *ce = dynamic_cast<CircuitElm *>(e); ce != nullptr && ce->isBoxElm())
        CircuitElm::sortBoxes(elmList);
    pushUndo();
    closeEditDialog();
    editDialog = new EditDialog(e, this);
    editDialog->adjustSize();
    // dock to the left of the sidebar, near the top, like the web version
    QPoint topRight = mapToGlobal(QPoint(width() - Sidebar::WIDTH - 16, 70));
    editDialog->move(topRight.x() - editDialog->width(), topRight.y());
    editDialog->show();
    if (CircuitElm *ce = dynamic_cast<CircuitElm *>(e))
        positionEditDialogNear(ce);
    else if (std::optional<Rectangle> anchor = e->getEditAnchor())
        positionEditDialogAbove(*anchor);
    editDialog->raise();
}

void CirSim::editTimeStep() {
    if (!timeStepEditor)
        timeStepEditor = std::make_unique<EditTimeStep>(this, sim.get());
    timeStepEditor->anchor = timeStepRect;
    doEdit(timeStepEditor.get());
}

// place the edit dialog just above a part of the canvas, centered on it but kept on the canvas
void CirSim::positionEditDialogAbove(const Rectangle &r) {
    QRect cr(canvasWidget()->mapToGlobal(QPoint(0, 0)), canvasWidget()->size());
    int w = editDialog->frameGeometry().width();
    int h = editDialog->frameGeometry().height();
    const int margin = 8;
    double x = std::min(cr.left() + r.x + (r.width - w) / 2, (double) cr.right() - w - margin);
    double y = cr.top() + r.y - h - margin;
    editDialog->move((int) std::max(x, (double) cr.left() + margin), (int) std::max(y, (double) cr.top() + margin));
}

// place the edit dialog beside the element being edited (right side preferred, else left),
// so it doesn't cover it.  If there isn't room on either side, leave it docked.
void CirSim::positionEditDialogNear(CircuitElm *elm) {
    const Rectangle &bb = elm->boundingBox;
    const auto &t = transform;
    QRect cr(canvasWidget()->mapToGlobal(QPoint(0, 0)), canvasWidget()->size());
    double ex1 = cr.left() + bb.x * t[0] + t[4];
    double ex2 = cr.left() + (bb.x + bb.width) * t[0] + t[4];
    double ey1 = cr.top() + bb.y * t[3] + t[5];
    double ey2 = cr.top() + (bb.y + bb.height) * t[3] + t[5];
    // frame size, since move() positions the frame
    int w = editDialog->frameGeometry().width();
    int h = editDialog->frameGeometry().height();
    const int gap = 64;
    const int margin = 8;

    double x;
    if (ex2 + gap + w <= cr.right() - margin)
        x = ex2 + gap;
    else if (ex1 - gap - w >= cr.left() + margin)
        x = ex1 - gap - w;
    else
        return;

    // vertically center on the element, kept within the canvas area
    double y = (ey1 + ey2) / 2 - h / 2.0;
    y = std::min(y, (double) std::max(cr.top(), cr.bottom() - h) - margin);
    y = std::max(y, (double) cr.top() + margin);

    editDialog->move((int) x, (int) y);
}

void CirSim::editPinLayout(ChipElm *chip, PinLayoutModel *model) {
    (new EditPinLayoutDialog(this, chip, model))->show();
}

void CirSim::doEditModel(Editable *e) {
    if (modelEditDialog != nullptr)
        modelEditDialog->close();
    modelEditDialog = new EditDialog(e, this);
    modelEditDialog->adjustSize();
    // offset below the main (non-modal) property editor so the two do not overlap
    QPoint pos = editDialog != nullptr ? editDialog->pos() + QPoint(0, 320)
                                       : mapToGlobal(QPoint(width() - Sidebar::WIDTH - 16 - modelEditDialog->width(), 390));
    modelEditDialog->move(pos);
    modelEditDialog->show();
    modelEditDialog->raise();
}

void CirSim::closeEditDialog() {
    if (editDialog != nullptr) {
        EditDialog *d = editDialog;
        editDialog = nullptr;
        d->close();
    }
}

void CirSim::editDialogClosed(EditDialog *d) {
    if (editDialog == d)
        editDialog = nullptr;
    if (modelEditDialog == d)
        modelEditDialog = nullptr;
    canvas->setFocus();
}

void CirSim::resetEditDialog() {
    // called from inside setEditValue(), while the dialog is handling a widget's signal,
    // so rebuild afterwards
    if (editDialog != nullptr) {
        EditDialog *d = editDialog;
        QTimer::singleShot(0, d, [this, d] {
            if (editDialog == d)
                d->resetDialog();
        });
    }
}

void CirSim::elementDeleted(CircuitElm *ce) {
    SimApp::elementDeleted(ce);
    if (mouse.getMouseElm() == ce)
        mouse.setMouseElm(nullptr);
    if (editDialog != nullptr && editDialog->elm == static_cast<Editable *>(ce))
        closeEditDialog();
}

void CirSim::alert(const std::string &message) {
    QMessageBox::information(this, "CircuitJS1", QString::fromStdString(message));
}

bool CirSim::confirm(const std::string &question) {
    return QMessageBox::question(this, "CircuitJS1", QString::fromStdString(question)) == QMessageBox::Yes;
}

void CirSim::addSlider(Scrollbar *sb) {
    if (sidebar != nullptr)
        sidebar->addSlider(sb);
}

void CirSim::removeSlider(Scrollbar *sb) {
    if (sidebar != nullptr)
        sidebar->removeSlider(sb);
}

void CirSim::updateSlider(Scrollbar *sb) {
    if (sidebar != nullptr)
        sidebar->updateSlider(sb);
}

void CirSim::addButton(PanelButton *b) {
    if (sidebar != nullptr)
        sidebar->addButton(b);
}

void CirSim::removeButton(PanelButton *b) {
    if (sidebar != nullptr)
        sidebar->removeButton(b);
}

void CirSim::updateButton(PanelButton *b) {
    if (sidebar != nullptr)
        sidebar->updateButton(b);
}

void CirSim::playAudio(const std::vector<short> &samples, int sampleRate, double volume) {
    if (!audioPlayer)
        audioPlayer = std::make_unique<AudioPlayer>();
    audioPlayer->setVolume(volume);
    if (!audioPlayer->play(samples, sampleRate))
        alert(Locale::LS("Can't play audio"));
}

void CirSim::stopAudio() {
    if (audioPlayer)
        audioPlayer->stop();
}

std::unique_ptr<LiveAudio> CirSim::startLiveAudio(int rate, double volume) {
    auto player = std::make_unique<LiveAudioPlayer>(rate, volume);
    if (!player->start())
        return nullptr;
    return player;
}

void CirSim::setAudioVolume(double volume) {
    if (audioPlayer)
        audioPlayer->setVolume(volume);
}

void CirSim::saveFile(const std::vector<unsigned char> &bytes, const std::string &suggestedName) {
    QString path = QFileDialog::getSaveFileName(this, QString(), QString::fromStdString(suggestedName));
    if (path.isEmpty())
        return;
    QFile f(path);
    if (!f.open(QIODevice::WriteOnly) || f.write((const char *) bytes.data(), (qint64) bytes.size()) != (qint64) bytes.size())
        alert(Locale::LS("Can't save file"));
}

bool CirSim::loadTextFile(std::string &name, std::string &contents) {
    QString path = QFileDialog::getOpenFileName(this);
    if (path.isEmpty())
        return false;
    QFile f(path);
    if (!f.open(QIODevice::ReadOnly)) {
        alert(Locale::LS("Can't read file"));
        return false;
    }
    contents = f.readAll().toStdString();
    name = QFileInfo(path).fileName().toStdString();
    return true;
}

bool CirSim::loadAudioFile(std::string &name, std::vector<float> &data, int &sampleRate) {
    QString path = QFileDialog::getOpenFileName(this, QString(), QString(),
                                                QString::fromStdString(Locale::LS("Audio files")) + " (*.wav *.mp3 *.flac);;" + QString::fromStdString(Locale::LS("All files")) + " (*)");
    if (path.isEmpty())
        return false;
    if (!AudioPlayer::decodeFile(path.toStdString(), data, sampleRate)) {
        alert(Locale::LS("Can't read audio file"));
        return false;
    }
    // the file name without its extension
    name = QFileInfo(path).completeBaseName().toStdString();
    return true;
}
