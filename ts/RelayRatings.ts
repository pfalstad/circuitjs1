// This file is part of CircuitJS1, licensed under the GNU General Public License,
// version 2 or later (see COPYING.txt).

import type { Rating } from "./Rating";
import type { RelayElm } from "./RelayElm";
import type { RelayCoilElm } from "./RelayCoilElm";

// The pull-in and drop-out currents are switching points, not safe operating limits.
export const coilVoltage: Rating<RelayElm | RelayCoilElm> = {
    key: "wv", label: "Relay coil voltage", field: "Coil Voltage Warning (V)", unit: "V", initial: 6,
    read: e => Math.abs(e.nodes[e.nCoil1].v - e.nodes[e.nCoil2].v),
    hint: "Check the coil supply voltage and the flyback protection.",
};

export const contactCurrent = {
    key: "wi", label: "Relay contact current", field: "Contact Current Warning (A)", unit: "A", initial: 1,
    hint: "Reduce the switched load or choose contacts with a higher current rating.",
} as const;
