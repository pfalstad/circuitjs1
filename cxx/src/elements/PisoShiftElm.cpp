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

#include "PisoShiftElm.h"

#include "../core/StringTokenizer.h"

#include <algorithm>
#include <cmath>

#include "../core/CircuitXMLDeserializer.h"
#include "../core/CircuitXMLSerializer.h"

void PisoShiftElm::postConstruct(StringTokenizer *st) {
    ChipElm::postConstruct(st);
    if (st != nullptr) {
        data.assign(bits, false);
        ChipElm::readBits(*st, data);
    } else {
        data.assign(bits, false);
        flags |= FLAG_NEW_BEHAVIOR;
    }
    setupPins();
}

void PisoShiftElm::dumpXmlState(XmlElement *doc, XmlElement *elem) {
    ChipElm::dumpXmlState(doc, elem);
    std::vector<bool> newData(data.size(), false);
    for (size_t i = 0; i < data.size(); i++)
        newData[i] = data[(i + dataIndex) % data.size()];
    CircuitXMLSerializer::dumpAttr(elem, "dt", ChipElm::writeBitsToString(newData));
}

void PisoShiftElm::undumpXml(CircuitXMLDeserializer &xml) {
    ChipElm::undumpXml(xml);
    data.assign(bits, false);
    dataIndex = 0;
    std::optional<std::string> dt = xml.parseStringAttr("dt", std::nullopt);
    if (dt)
        ChipElm::readBitsFromString(*dt, data);
}

void PisoShiftElm::reset() {
    ChipElm::reset();
    data.assign(bits, false);
}

void PisoShiftElm::setupPins() {
    int extraW = (hasClkInhibit() ? 1 : 0) + (hasClear() ? 1 : 0);
    sizeX = bits + 2;
    sizeY = 3 + extraW;
    pins.assign(getPostCount(), Pin());
    pins[0] = Pin(this, 1, SIDE_W, syncLoad() ? "/LD" : "LD");
    pins[0].fixName();
    pins[1] = Pin(this, 2, SIDE_W, "");
    pins[1].clock = true;
    // with parallel outputs, Q(n-1) moves to the end of the Q row rather than appearing twice
    pins[2] = hasParOut() ? Pin(this, bits, SIDE_S, "Q" + std::to_string(bits - 1))
                          : Pin(this, 1, SIDE_E, "Q" + std::to_string(hasNewBhvr() ? bits - 1 : bits));
    pins[2].output = true;
    if (hasNewBhvr()) {
        pins[3] = Pin(this, 0, SIDE_W, "SER");
        dataPinIndex = 4;
    } else {
        dataPinIndex = 3;
    }
    for (int i = 0; i < bits; i++)
        pins[dataPinIndex + i] = Pin(this, bits - i, SIDE_N, "D" + std::to_string(bits - (i + 1)));

    int n = dataPinIndex + bits;
    parOutPinIndex = invOutPinIndex = clearPinIndex = inhibitPinIndex = -1;
    if (hasParOut()) {
        // Q0..Q(n-2), each under its D input; Q(n-1) is post 2
        parOutPinIndex = n;
        for (int k = 0; k < bits - 1; k++) {
            pins[n + k] = Pin(this, k + 1, SIDE_S, "Q" + std::to_string(k));
            pins[n + k].output = true;
        }
        n += bits - 1;
    }
    if (hasInvOut()) {
        invOutPinIndex = n;
        pins[n] = Pin(this, hasParOut() ? 1 : 2, SIDE_E, "/Q" + std::to_string(bits - 1));
        pins[n].fixName();
        pins[n].output = true;
        n++;
    }
    int w = 3;
    if (hasClkInhibit()) {
        inhibitPinIndex = n;
        pins[n++] = Pin(this, w++, SIDE_W, "INH");
    }
    if (hasClear()) {
        clearPinIndex = n;
        pins[n] = Pin(this, w++, SIDE_W, "/CLR");
        pins[n].fixName();
        n++;
    }
    writeOutputs();
    allocNodes();
}

bool PisoShiftElm::stage(int k) {
    if (data.empty())
        return false;
    if (!hasNewBhvr())
        return dataIndex >= 0 && dataIndex < (int) data.size() && data[dataIndex];
    return data[(dataIndex + bits - 1 - k) % bits];
}

void PisoShiftElm::writeOutputs() {
    if (!hasNewBhvr() || (int) data.size() != bits || pins.size() < 3)
        return;
    bool last = stage(bits - 1);
    pins[2].value = last;
    if (parOutPinIndex >= 0)
        for (int k = 0; k < bits - 1; k++)
            pins[parOutPinIndex + k].value = stage(k);
    if (invOutPinIndex >= 0)
        pins[invOutPinIndex].value = !last;
}

void PisoShiftElm::execute() {
    if (hasNewBhvr() && (syncLoad() || parOutPinIndex >= 0 || clearPinIndex >= 0 || invOutPinIndex >= 0 ||
                         inhibitPinIndex >= 0)) {
        executeExtended();
        return;
    }
    // LOAD raised
    if (pins[0].value != loadState) {
        loadState = pins[0].value;
        if (loadState && !data.empty()) {
            if (hasNewBhvr()) {
                pins[2].value = pins[dataPinIndex].value;
                dataIndex = 0;
            } else {
                dataIndex = -1;
            }
            for (size_t i = 0; i < data.size(); i++)
                data[i] = pins[dataPinIndex + i].value;
        }
    }
    // CLK raised
    if (pins[1].value != clockState) {
        clockState = pins[1].value;
        if (clockState) {
            if (dataIndex >= 0)
                data[dataIndex] = hasNewBhvr() && pins[3].value;
            dataIndex++;
            if (dataIndex >= (int) data.size())
                dataIndex = 0;
            pins[2].value = data[dataIndex];
        }
    }
}

void PisoShiftElm::load() {
    for (size_t i = 0; i < data.size(); i++)
        data[i] = pins[dataPinIndex + i].value;
    dataIndex = 0;
}

void PisoShiftElm::executeExtended() {
    // internal clock = CLK OR INH, as on the 74166
    bool clk = pins[1].value || (inhibitPinIndex >= 0 && pins[inhibitPinIndex].value);
    bool rising = clk && !clockState;
    clockState = clk;
    if (clearPinIndex >= 0 && !pins[clearPinIndex].value) {
        std::fill(data.begin(), data.end(), false);
        dataIndex = 0;
    } else if (syncLoad()) {
        if (rising) {
            if (!pins[0].value)
                load();
            else
                shift();
        }
    } else {
        if (pins[0].value != loadState) {
            loadState = pins[0].value;
            if (loadState)
                load();
        }
        if (rising)
            shift();
    }
    writeOutputs();
}

void PisoShiftElm::shift() {
    // the slot holding Q's value is reused for the new stage 0
    data[dataIndex] = pins[3].value;
    dataIndex = (dataIndex + 1) % (int) data.size();
}

static const std::pair<int, const char *> PISO_OPTIONS[] = {
    {PisoShiftElm::FLAG_SYNC_LOAD, "Synchronous Load (/LD)"},
    {PisoShiftElm::FLAG_PAR_OUT, "Parallel Outputs"},
    {PisoShiftElm::FLAG_INV_OUT, "Inverted Output"},
    {PisoShiftElm::FLAG_CLEAR, "Clear Pin"},
    {PisoShiftElm::FLAG_CLK_INHIBIT, "Clock Inhibit Pin"},
};
static constexpr int PISO_OPTION_COUNT = 5;

std::optional<EditInfo> PisoShiftElm::getChipEditInfo(int n) {
    if (n == 0)
        return EditInfo("# of Bits", bits, 1, 1).setDimensionless().setStructural();
    if (hasNewBhvr() && n >= 1 && n <= PISO_OPTION_COUNT) {
        const auto &o = PISO_OPTIONS[n - 1];
        return EditInfo::createCheckbox(o.second, (flags & o.first) != 0).setStructural();
    }
    return std::nullopt;
}

void PisoShiftElm::setChipEditValue(int n, EditInfo &ei) {
    if (n == 0 && ei.value != bits && ei.value >= 1) {
        bits = (int) std::trunc(ei.value);
        data.assign(bits, false);
        dataIndex = 0;
        setupPins();
        setPoints();
    }
    if (hasNewBhvr() && n >= 1 && n <= PISO_OPTION_COUNT) {
        flags = ei.changeFlag(flags, PISO_OPTIONS[n - 1].first);
        setupPins();
        setPoints();
    }
}
