// This file is part of CircuitJS1, licensed under the GNU General Public License,
// version 2 or later (see COPYING.txt).

import type { CircuitElm } from "./CircuitElm";
import type { Rating } from "./Rating";

// Use the voltage between supply pins even when neither is at ground.
export function supplyRatings<T extends CircuitElm>(voltage: (e: T) => number,
                                                    limit: Rating<T>["initial"]): readonly Rating<T>[] {
    return [
        { key: "wv", label: "IC supply voltage", field: "Supply Voltage Warning (V)", unit: "V", initial: limit,
          read: e => Math.max(0, voltage(e)), hint: "Reduce the voltage between the supply pins." },
        { key: "wr", label: "IC reverse supply voltage", field: "Reverse Supply Warning (V)", unit: "V", initial: .3,
          read: e => Math.max(0, -voltage(e)), hint: "Check the polarity of the supply pins." },
    ];
}
