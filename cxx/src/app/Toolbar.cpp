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

#include "Toolbar.h"

#include "ComponentSearch.h"

#include <QApplication>
#include <QFontDatabase>
#include <QLabel>
#include <QCursor>
#include <QEvent>
#include <QFrame>
#include <QKeyEvent>
#include <QMouseEvent>
#include <QTimer>
#include <QGridLayout>
#include <QPainter>
#include <QRegularExpression>
#include <QSvgRenderer>
#include <QToolButton>

#include "CirSim.h"
#include "ToolbarIcons.h"
#include "core/ElementFactory.h"
#include "core/Locale.h"
#include "elements/GroundElm.h"

static QString LS(const char *s) { return QString::fromStdString(Locale::LS(s)); }

// icon colors follow the UI theme (CirSim::isDarkTheme())
static QColor iconColorFor() { return CirSim::isDarkTheme() ? QColor("#d8d8d8") : QColor("#333"); }
static QColor activeColorFor() { return CirSim::isDarkTheme() ? QColor("#5aa9ff") : QColor("#007bff"); }
#define iconColor iconColorFor()
#define activeColor activeColorFor()

// glyphs in the fontello icon font (font/fontello.css)
static constexpr int ICON_SCISSORS = 0xe806;
static constexpr int ICON_ZOOM_11 = 0xe807;
static constexpr int ICON_ZOOM_IN = 0xe80a;
static constexpr int ICON_ZOOM_OUT = 0xe80b;
static constexpr int ICON_SEARCH = 0xe814;
static constexpr int ICON_FORWARD = 0xe818;
static constexpr int ICON_COPY = 0xf0c5;
static constexpr int ICON_PASTE = 0xf0ea;
static constexpr int ICON_REPLY = 0xf112;
static constexpr int ICON_CLONE = 0xf24d;

// Toolbar.makeSvg(): the icons are drawn in a 24x24 box; scale to the requested size
QPixmap Toolbar::svgPixmap(const char *svg, int size, const QColor &color, qreal dpr) {
    QString s = QString::fromUtf8(svg);
    double scale = size / 24.0;
    QString inner = s.mid(5, s.size() - 11);  // strip "<svg>" and "</svg>"
    QString doc = QString("<svg xmlns='http://www.w3.org/2000/svg' width='%1' height='%1'>"
                          "<g transform='scale(%2)'>%3</g></svg>")
                      .arg(size).arg(scale).arg(inner);
    doc.replace("currentColor", color.name());
    // QtSvg doesn't know CSS generic families; asking for one costs a slow font lookup
    doc.replace("font-family='sans-serif'", "font-family='Helvetica'");
    // nor dominant-baseline, so move text down by half the height of a capital letter
    static const QRegularExpression textTag("<text [^>]*dominant-baseline='central'[^>]*>");
    static const QRegularExpression fontSize(" font-size='([\\d.]+)px'"), textY(" y='([\\d.]+)'");
    for (qsizetype pos = 0;;) {
        QRegularExpressionMatch m = textTag.match(doc, pos);
        if (!m.hasMatch())
            break;
        QString tag = m.captured();
        double y = textY.match(tag).captured(1).toDouble() + fontSize.match(tag).captured(1).toDouble() * .36;
        tag.replace(textY, QString(" y='%1'").arg(y));
        doc.replace(m.capturedStart(), m.capturedLength(), tag);
        pos = m.capturedStart() + tag.size();
    }
    QSvgRenderer r(doc.toUtf8());
    QPixmap pm(QSize(size, size) * dpr);
    pm.fill(Qt::transparent);
    pm.setDevicePixelRatio(dpr);
    QPainter p(&pm);
    r.render(&p, QRectF(0, 0, size, size));
    return pm;
}

static Toolbar::IconColors toolbarIconColors() {
    return {iconColor, activeColor, CirSim::isDarkTheme() ? QColor("#666") : QColor("#bbb")};
}

QIcon Toolbar::fontIcon(int glyph, int size, qreal dpr) { return fontIcon(glyph, size, dpr, toolbarIconColors()); }

QIcon Toolbar::svgIcon(const char *svg, int size, qreal dpr) { return svgIcon(svg, size, dpr, toolbarIconColors()); }

QIcon Toolbar::fontIcon(int glyph, int size, qreal dpr, const IconColors &colors) {
    static QString family;
    if (family.isEmpty()) {
        int id = QFontDatabase::addApplicationFont(CirSim::resourceDir() + "/font/fontello.ttf");
        if (id >= 0)
            family = QFontDatabase::applicationFontFamilies(id).value(0);
    }
    QIcon icon;
    for (auto [mode, c] : {std::pair(QIcon::Normal, colors.normal), std::pair(QIcon::Active, colors.active),
                           std::pair(QIcon::Disabled, colors.disabled)}) {
        QPixmap pm(QSize(size, size) * dpr);
        pm.fill(Qt::transparent);
        pm.setDevicePixelRatio(dpr);
        QPainter p(&pm);
        QFont f(family);
        f.setPixelSize(size);
        p.setFont(f);
        p.setPen(c);
        p.drawText(QRectF(0, 0, size, size), Qt::AlignCenter, QString(QChar(glyph)));
        icon.addPixmap(pm, mode);
    }
    return icon;
}

QIcon Toolbar::svgIcon(const char *svg, int size, qreal dpr, const IconColors &c) {
    QIcon icon;
    icon.addPixmap(svgPixmap(svg, size, c.normal, dpr), QIcon::Normal, QIcon::Off);
    icon.addPixmap(svgPixmap(svg, size, c.active, dpr), QIcon::Normal, QIcon::On);
    icon.addPixmap(svgPixmap(svg, size, c.active, dpr), QIcon::Active, QIcon::Off);
    icon.addPixmap(svgPixmap(svg, size, c.disabled, dpr), QIcon::Disabled, QIcon::Off);
    return icon;
}

// set an icon made from svg, and remember the svg so refreshTheme() can redraw it
void Toolbar::setSvgIcon(QToolButton *b, const char *svg, int size) {
    b->setProperty("svgIcon", QVariant::fromValue((qulonglong) (quintptr) svg));
    b->setProperty("svgIconSize", size);
    b->setIcon(svgIcon(svg, size, devicePixelRatioF()));
}

// the UI theme changed: redraw the icons in its colors and restyle
void Toolbar::refreshTheme() {
    applyStyle();
    QList<QToolButton *> buttons = findChildren<QToolButton *>();
    for (QFrame *p : palettes)
        buttons += p->findChildren<QToolButton *>();
    for (QToolButton *b : buttons) {
        QVariant svg = b->property("svgIcon");
        if (svg.isValid())
            b->setIcon(svgIcon((const char *) (quintptr) svg.toULongLong(), b->property("svgIconSize").toInt(),
                               devicePixelRatioF()));
        QVariant glyph = b->property("fontGlyph");
        if (glyph.isValid())
            b->setIcon(fontIcon(glyph.toInt(), 24, devicePixelRatioF()));
    }
}

void Toolbar::applyStyle() {
    setStyleSheet("QToolBar { background: palette(window); border: 1px solid palette(mid); padding: 2px; spacing: 3px; }"
                  "QToolButton { border: none; padding: 1px; }"
                  "QToolButton:checked { background: palette(midlight); }");
    for (QFrame *p : palettes)
        p->setStyleSheet("QFrame#palette { background: palette(base); border: 1px solid palette(mid); }"
                         "QToolButton { border: none; padding: 0px; background: transparent; }");
}

namespace {
// The mode label takes whatever space the buttons and the search field leave, and is cut short
// if that isn't enough, so that it doesn't push the search field off the end of the toolbar.
class ModeLabel : public QLabel {
public:
    ModeLabel() { setSizePolicy(QSizePolicy::Expanding, QSizePolicy::Preferred); }
    QSize sizeHint() const override { return QSize(0, QLabel::sizeHint().height()); }
    QSize minimumSizeHint() const override { return sizeHint(); }

protected:
    void paintEvent(QPaintEvent *) override {
        QPainter p(this);
        QFont f = font();
        f.setPixelSize(14);
        p.setFont(f);
        p.setPen(palette().color(QPalette::WindowText));
        QRect r = rect().adjusted(8, 0, -8, 0);
        QString s = p.fontMetrics().elidedText(text(), Qt::ElideRight, r.width());
        p.drawText(r, Qt::AlignLeft | Qt::AlignVCenter, s);
        setToolTip(s == text() ? QString() : text());
    }
};

// forwards every event in the application to Toolbar::handleToolbarDrag()
class ToolbarDragFilter : public QObject {
public:
    ToolbarDragFilter(QObject *parent, std::function<bool(QObject *, QEvent *)> f) : QObject(parent), f(f) {}
    bool eventFilter(QObject *obj, QEvent *e) override { return f(obj, e); }
    std::function<bool(QObject *, QEvent *)> f;
};
}

Toolbar::Toolbar(CirSim *a) : QToolBar(a), app(a) {
    dragFilter = new ToolbarDragFilter(this, [this](QObject *obj, QEvent *e) { return handleToolbarDrag(obj, e); });
    setMovable(false);
    setFloatable(false);
    setIconSize(QSize(24, 24));

    // the palette stays open while the mouse is over its button or the palette itself.
    // Polling is simpler and more reliable than tracking leave events across two windows.
    paletteCloser = new QTimer(this);
    paletteCloser->setInterval(50);
    connect(paletteCloser, &QTimer::timeout, this, [this] {
        // (a variant being dragged from the palette keeps it open until the drop)
        if (openPalette == nullptr || app->mouse.isToolbarDragPending())
            return;
        QPoint pos = QCursor::pos();
        bool overButton = openPaletteButton->rect().contains(openPaletteButton->mapFromGlobal(pos));
        if (!overButton && !openPalette->frameGeometry().contains(pos))
            closeAllPalettes();
    });

    undoButton = createFontButton(ICON_REPLY, LS("Undo"), [this] { app->undoManager->doUndo(); });
    redoButton = createFontButton(ICON_FORWARD, LS("Redo"), [this] { app->undoManager->doRedo(); });
    createFontButton(ICON_SCISSORS, LS("Cut"), [this] { if (!app->isReadOnly()) app->doCut(nullptr); });
    createFontButton(ICON_COPY, LS("Copy"), [this] { app->doCopy(nullptr); });
    createFontButton(ICON_PASTE, LS("Paste"), [this] { if (!app->isReadOnly()) app->doPaste(); });
    createFontButton(ICON_CLONE, LS("Duplicate"), [this] { if (!app->isReadOnly()) app->doDuplicate(nullptr); });
    createFontButton(ICON_SEARCH, LS("Find Component/Command..."), [this] { app->openCommandPalette(); });

    createFontButton(ICON_ZOOM_11, LS("Zoom 100%"), [this] { app->mouse.setCircuitScale(1, true); app->repaint(); });
    createFontButton(ICON_ZOOM_IN, LS("Zoom In"), [this] { app->mouse.zoomCircuit(20, true); app->repaint(); });
    createFontButton(ICON_ZOOM_OUT, LS("Zoom Out"), [this] { app->mouse.zoomCircuit(-20, true); app->repaint(); });

    using namespace ToolbarIcons;
    createButtonSet({{routedWireIcon, "RoutedWireElm"}, {wireIcon, "WireElm"}});
    createButtonSet({{resistorIcon, "ResistorElm"}, {potIcon, "PotElm"}});
    // the symbols, in the order of GroundElm's symbolType
    createButtonSet({{groundIcon, "GroundElm:0"}, {chassisGroundIcon, "GroundElm:1"},
                     {signalGroundIcon, "GroundElm:2"}, {commonGroundIcon, "GroundElm:3"}});
    createButtonSet({{capacitorIcon, "CapacitorElm"}, {polarCapacitorIcon, "PolarCapacitorElm"}});
    createButtonSet({{inductIcon, "InductorElm"}, {transformerIcon, "TransformerElm"},
                     {tappedTransformerIcon, "TappedTransformerElm"}});
    createButtonSet({{diodeIcon, "DiodeElm"}, {ledIcon, "LEDElm"}, {zenerIcon, "ZenerElm"},
                     {schottkyIcon, "SchottkyElm"}});
    createButtonSet({{voltage2Icon, "DCVoltageElm"}, {acSrcIcon, "ACVoltageElm"}, {currentIcon, "CurrentElm"}});
    createButtonSet({{railIcon, "RailElm"}, {acRailIcon, "ACRailElm"}, {squareRailIcon, "SquareRailElm"},
                     {clockIcon, "ClockElm"}});
    createButtonSet({{switchIcon, "SwitchElm"}, {pushSwitchIcon, "PushSwitchElm"}, {spdtIcon, "Switch2Elm"},
                     {dpdtIcon, "DPDTSwitchElm"}, {aswitch1Icon, "AnalogSwitchElm"},
                     {aswitch2Icon, "AnalogSwitch2Elm"}, {relayIcon, "RelayElm"}, {relayCoilIcon, "RelayCoilElm"},
                     {relayContactIcon, "RelayContactElm"}});
    createButtonSet({{opAmpBotIcon, "OpAmpElm"}, {opAmpTopIcon, "OpAmpSwapElm"}});
    createButtonSet({{transistorIcon, "NTransistorElm"}, {pnpTransistorIcon, "PTransistorElm"},
                     {scrIcon, "SCRElm"}, {triacIcon, "TriacElm"}, {diacIcon, "DiacElm"}});
    createButtonSet({{fetIcon, "NMosfetElm"}, {fetIcon2, "PMosfetElm"}, {njfetIcon, "NJfetElm"},
                     {pjfetIcon, "PJfetElm"}});
    createButtonSet({{inverterIcon, "InverterElm"}, {schmittIcon, "SchmittElm"},
                     {invertingSchmittIcon, "InvertingSchmittElm"}, {triStateIcon, "TriStateElm"}});
    createButtonSet({{andIcon, "AndGateElm"}, {nandIcon, "NandGateElm"}, {orIcon, "OrGateElm"},
                     {norIcon, "NorGateElm"}, {xorIcon, "XorGateElm"}, {xnorIcon, "XnorGateElm"}});
    createButtonSet({{logicInputIcon, "LogicInputElm"}, {logicOutputIcon, "LogicOutputElm"},
                     {analogOutputIcon, "OutputElm"}, {lampIcon, "LampElm"}, {sevenSegIcon, "SevenSegElm"}});
    createButtonSet({{voltmeterIcon, "ProbeElm"}, {ammeterIcon, "AmmeterElm"}, {ohmmeterIcon, "OhmMeterElm"}});
    createButtonSet({{labeledNodeIcon, "LabeledNodeElm"}, {textIcon, "TextElm"}, {boxIcon, "BoxElm"},
                     {lineIcon, "LineElm"}});
    createButtonSet({{dFlipFlopIcon, "DFlipFlopElm"}, {jkFlipFlopIcon, "JKFlipFlopElm"},
                     {tFlipFlopIcon, "TFlipFlopElm"}, {latchIcon, "LatchElm"}, {counterIcon, "CounterElm"},
                     {muxIcon, "MultiplexerElm"}, {adderIcon, "FullAdderElm"}, {timerIcon, "TimerElm"}});
    setEuroResistors(app->options.euroResistor);

    // the mode label
    modeLabel = new ModeLabel();
    applyStyle();
    addWidget(modeLabel);

    // the component search field, at the right end
    addWidget(new ComponentSearch(app));
}

void Toolbar::setEuroResistors(bool euro) {
    setVariantIcon("ResistorElm", euro ? ToolbarIcons::euroResistorIcon : ToolbarIcons::resistorIcon);
    setVariantIcon("PotElm", euro ? ToolbarIcons::euroPotIcon : ToolbarIcons::potIcon);
}

void Toolbar::setVariantIcon(const QString &key, const char *icon) {
    Variant &v = variants[key];
    v.icon = icon;
    setSvgIcon(v.paletteButton, icon, 40);
    if (isVariantShown(key))
        showVariant(key);
}

bool Toolbar::isVariantShown(const QString &key) {
    return variants[key].button->property("variant").toString() == key;
}

QString Toolbar::variantLabel(const QString &key) {
    QString cls = key.section(':', 0, 0), symbol = key.section(':', 1);
    QString label = app->classToLabelMap.value(cls, cls);
    return symbol.isEmpty() ? label : label + " (" + LS(GroundElm::symbolNames[symbol.toInt()]) + ")";
}

void Toolbar::showVariant(const QString &key) {
    const Variant &v = variants[key];
    QString cls = key.section(':', 0, 0);
    highlightableButtons.remove(v.button->property("cls").toString());
    setSvgIcon(v.button, v.icon, 24);
    v.button->setToolTip(variantLabel(key));
    v.button->setProperty("cls", cls);
    v.button->setProperty("variant", key);
    highlightableButtons[cls] = v.button;
}

void Toolbar::selectVariant(const QString &key) {
    QString symbol = key.section(':', 1);
    if (!symbol.isEmpty())
        GroundElm::lastSymbolType = symbol.toInt();
    showVariant(key);
    app->setMouseMode(key.section(':', 0, 0));
}

void Toolbar::syncGroundButton() {
    QString key = "GroundElm:" + QString::number(GroundElm::lastSymbolType);
    if (variants.contains(key) && !isVariantShown(key))
        showVariant(key);
}

void Toolbar::enableUndoRedo(bool undo, bool redo) {
    undoButton->setEnabled(undo);
    redoButton->setEnabled(redo);
}

QToolButton *Toolbar::createFontButton(int glyph, const QString &tooltip, std::function<void()> action) {
    QToolButton *b = new QToolButton();
    b->setIcon(fontIcon(glyph, 24, devicePixelRatioF()));
    b->setProperty("fontGlyph", glyph);
    b->setToolTip(tooltip);
    b->setAutoRaise(true);
    if (action)
        connect(b, &QToolButton::clicked, this, action);
    else
        b->setEnabled(false);
    addWidget(b);
    return b;
}

QToolButton *Toolbar::createIconButtonForClass(const char *icon, const QString &cls) {
    QToolButton *b = new QToolButton();
    setSvgIcon(b, icon, 24);
    b->setToolTip(app->classToLabelMap.value(cls, cls));
    b->setCheckable(true);
    b->setAutoRaise(true);
    b->setProperty("cls", cls);
    b->setEnabled(ElementFactory::hasClass(cls.toStdString()));
    addDragSupport(b);
    connect(b, &QToolButton::clicked, this, [this, b] { buttonClicked(b); });
    highlightableButtons[cls] = b;
    addWidget(b);
    return b;
}

QToolButton *Toolbar::createButtonSet(const std::vector<std::pair<const char *, QString>> &info) {
    QToolButton *b = createIconButtonForClass(info[0].first, info[0].second.section(':', 0, 0));
    b->setToolTip(variantLabel(info[0].second));
    b->setProperty("variant", info[0].second);

    // a frameless popup that doesn't take focus from the main window
    QFrame *palette = new QFrame(this, Qt::ToolTip | Qt::FramelessWindowHint);
    palette->setAttribute(Qt::WA_ShowWithoutActivating);
    palette->setObjectName("palette");
    palette->setStyleSheet("QFrame#palette { background: palette(base); border: 1px solid palette(mid); }"
                           "QToolButton { border: none; padding: 0px; background: transparent; }");
    QGridLayout *layout = new QGridLayout(palette);
    layout->setContentsMargins(5, 5, 5, 5);
    layout->setSpacing(0);
    const int columns = info.size() > 6 ? 2 : 1;
    if (columns > 1)
        layout->setHorizontalSpacing(8);

    bool anyEnabled = false;
    for (const auto &v : info) {
        const char *icon = v.first;
        QString key = v.second;
        QString cls = key.section(':', 0, 0);
        QToolButton *vb = new QToolButton(palette);
        setSvgIcon(vb, icon, 40);
        vb->setIconSize(QSize(40, 40));
        vb->setAutoRaise(true);
        vb->setToolTip(variantLabel(key));
        bool ok = ElementFactory::hasClass(cls.toStdString());
        vb->setEnabled(ok);
        anyEnabled |= ok;
        vb->setProperty("cls", cls);
        vb->setProperty("paletteVariant", key);
        variants[key] = Variant{icon, b, vb};
        connect(vb, &QToolButton::clicked, this, [this, key] {
            selectVariant(key);
            closeAllPalettes();
        });
        // pressing and dragging (rather than just clicking) a variant drops that
        // variant directly, instead of switching modes
        addDragSupport(vb);
        int n = layout->count();
        layout->addWidget(vb, n / columns, n % columns);
    }
    palette->adjustSize();
    palettes[b] = palette;
    b->installEventFilter(this);
    // the set is usable if any of its variants is
    b->setEnabled(anyEnabled);
    return b;
}

void Toolbar::addDragSupport(QToolButton *b) {
    b->setProperty("dragSource", true);
    b->installEventFilter(this);
}

// show the palette on mouse-over (b's Enter event); start toolbar drags
bool Toolbar::eventFilter(QObject *obj, QEvent *e) {
    // (a pending toolbar drag is handled by dragFilter)
    if (app->mouse.isToolbarDragPending())
        return QToolBar::eventFilter(obj, e);
    QToolButton *b = qobject_cast<QToolButton *>(obj);
    if (b == nullptr)
        return QToolBar::eventFilter(obj, e);
    const QString paletteVariant = b->property("paletteVariant").toString();
    if (e->type() == QEvent::Enter) {
        syncGroundButton();
        if (palettes.contains(b) && b->isEnabled())
            showPalette(b, palettes[b]);
        // while hovering over an element-creation button, tell the user how to use it
        if (b->property("dragSource").toBool() && b->isEnabled()) {
            QString label = !paletteVariant.isEmpty() ? variantLabel(paletteVariant)
                                                      : app->classToLabelMap.value(b->property("cls").toString());
            if (!label.isEmpty())
                setModeLabel(QString::fromStdString(Locale::LSF("%1: Drag And Drop To Create", label.toStdString())));
        }
    } else if (e->type() == QEvent::Leave && b->property("dragSource").toBool()) {
        app->updateToolbar();
    } else if (e->type() == QEvent::MouseButtonPress && b->property("dragSource").toBool() && b->isEnabled()) {
        QMouseEvent *me = static_cast<QMouseEvent *>(e);
        if (me->button() == Qt::LeftButton) {
            if (!paletteVariant.isEmpty())
                selectVariant(paletteVariant);
            app->mouse.beginToolbarDrag(b->property("cls").toString(), me->globalPosition().toPoint());
            if (app->mouse.isToolbarDragPending()) {
                dragButton = b;
                qApp->installEventFilter(dragFilter);
            }
        }
    }
    return QToolBar::eventFilter(obj, e);
}

// A press-and-drag gesture started on a toolbar icon may end up anywhere (not just
// over the canvas), so it is tracked for the whole application while it's pending.
bool Toolbar::handleToolbarDrag(QObject *obj, QEvent *e) {
    MouseManager &mouse = app->mouse;
    auto finish = [this] {
        qApp->removeEventFilter(dragFilter);
        if (dragButton != nullptr)
            dragButton->setDown(false);
        dragButton = nullptr;
        // a variant dragged from its palette: close the palette now
        closeAllPalettes();
    };
    if (!mouse.isToolbarDragPending()) {
        qApp->removeEventFilter(dragFilter);
        dragButton = nullptr;
        return false;
    }
    // mouse events reach the QWindow and then the widget; handle them once, at the widget
    bool isWidget = obj->isWidgetType();
    switch (e->type()) {
    case QEvent::MouseMove: {
        if (!isWidget)
            return false;
        QMouseEvent *me = static_cast<QMouseEvent *>(e);
        mouse.toolbarDragMove(me->globalPosition().toPoint(), me->modifiers() & Qt::ShiftModifier);
        // once the drag is underway, the button shouldn't see it (it would show itself
        // pressed again when the mouse is back over it)
        return mouse.isToolbarDragActive();
    }
    case QEvent::MouseButtonRelease: {
        if (!isWidget)
            return false;
        QMouseEvent *me = static_cast<QMouseEvent *>(e);
        if (me->button() != Qt::LeftButton)
            return false;
        QToolButton *b = dragButton;
        bool wasActive = mouse.isToolbarDragActive();
        qApp->removeEventFilter(dragFilter);
        dragButton = nullptr;
        if (wasActive) {
            // un-press the button first so the release doesn't count as a click
            if (b != nullptr)
                b->setDown(false);
            closeAllPalettes();
        }
        mouse.toolbarDragEnd(me->globalPosition().toPoint());
        return false;
    }
    case QEvent::KeyPress:
    case QEvent::KeyRelease: {
        QKeyEvent *ke = static_cast<QKeyEvent *>(e);
        if (ke->isAutoRepeat())
            return true;
        if (ke->key() == Qt::Key_Escape && e->type() == QEvent::KeyPress) {
            mouse.cancelToolbarDrag();
            finish();
            return true;
        }
        if (ke->key() == Qt::Key_Shift) {
            mouse.toolbarDragOrientationChanged(e->type() == QEvent::KeyPress);
            return true;
        }
        return false;
    }
    case QEvent::ApplicationDeactivate:
        mouse.cancelToolbarDrag();
        finish();
        return false;
    default:
        return false;
    }
}

void Toolbar::showPalette(QToolButton *b, QFrame *palette) {
    if (openPalette == palette)
        return;
    closeAllPalettes();
    // just below the button, a little to the left, like the web version
    palette->move(b->mapToGlobal(QPoint(-12, b->height() - 2)));
    palette->show();
    palette->raise();
    openPalette = palette;
    openPaletteButton = b;
    paletteCloser->start();
}

void Toolbar::closeAllPalettes() {
    paletteCloser->stop();
    if (openPalette != nullptr)
        openPalette->hide();
    openPalette = nullptr;
    openPaletteButton = nullptr;
}

void Toolbar::buttonClicked(QToolButton *b) {
    QString cls = b->property("cls").toString();
    if (b == activeButton || !ElementFactory::hasClass(cls.toStdString())) {
        // clicking the active button again goes back to Select
        // (a button set whose default isn't ported yet just shows its palette)
        app->setMouseMode("Select");
    } else {
        app->setMouseMode(cls);
    }
}

void Toolbar::setModeLabel(const QString &text) {
    modeLabel->setText(text);
}

void Toolbar::highlightButton(const QString &key) {
    syncGroundButton();
    // the mode may be a variant its button isn't showing (picked from the menu or with a shortcut)
    if (variants.contains(key) && !isVariantShown(key))
        showVariant(key);
    if (activeButton != nullptr)
        activeButton->setChecked(false);
    activeButton = highlightableButtons.value(key, nullptr);
    if (activeButton != nullptr)
        activeButton->setChecked(true);
}
