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

// Strings of the mobile shell (mobile.html) only. Everything that comes from the
// simulator itself (element names, circuit titles, dialogs) goes through Locale.LS()
// like on the desktop page. English is the source language; Polish is the only
// translation so far. Add a language by adding a table below.

const pl: Record<string, string> = {
    "Circuits": "Układy",
    "Center": "Wyśrodkuj",
    "Scopes": "Oscyloskopy",
    "Edit": "Edytuj",
    "Done": "Gotowe",
    "+ Element": "+ Element",
    "Add": "Dodaj",
    "Wire": "Przewód",
    "Undo": "Cofnij",
    "Redo": "Ponów",
    "Cancel": "Anuluj",
    "Vertical": "Pionowo",
    "Run": "Start",
    "Pause": "Pauza",
    "Reset": "Reset",
    "Menu": "Menu",
    "Close": "Zamknij",
    "Search circuits…": "Szukaj układów…",
    "Search components…": "Szukaj elementów…",
    "Recently opened": "Ostatnio otwierane",
    "My circuit (last edited)": "Mój układ (ostatnio edytowany)",
    "Blank circuit": "Pusty układ",
    "No matches": "Brak wyników",
    "Loading…": "Wczytywanie…",
    "Can't load the circuit list": "Nie udało się wczytać listy układów",
    "Show in scope": "Pokaż na oscyloskopie",
    "All properties": "Wszystkie właściwości",
    "Rotate": "Obróć",
    "Swap terminals": "Zamień końcówki",
    "Duplicate": "Duplikuj",
    "Delete": "Usuń",
    "Scope": "Oscyloskop",
    "Settings": "Ustawienia",
    "Clear": "Wyczyść",
    "Remove": "Usuń",
    "Slower": "Wolniej",
    "Faster": "Szybciej",
    "Scope height": "Wysokość oscyloskopów",
    "No scopes. Tap an element and choose “Show in scope”.":
        "Brak oscyloskopów. Dotknij elementu i wybierz „Pokaż na oscyloskopie”.",
    "Simulation speed": "Prędkość symulacji",
    "Current speed": "Prędkość prądu",
    "Show current": "Pokazuj prąd",
    "Show voltage colors": "Kolory napięć",
    "Show values": "Pokazuj wartości",
    "European resistors": "Europejskie symbole",
    "White background": "Białe tło",
    "Share link": "Udostępnij link",
    "Save file": "Zapisz plik",
    "Drag an element to move it": "Przeciągnij element, aby go przesunąć",
    "Import from text": "Importuj z tekstu",
    "Open full version": "Otwórz pełną wersję",
    "About / license": "O programie / licencja",
    "Link copied": "Skopiowano link",
    "Common": "Najczęstsze",
    "All components": "Wszystkie elementy",
    "Tap the circuit to place: ": "Dotknij układu, aby wstawić: ",
    "Draw wires with your finger": "Rysuj przewody palcem",
    "Resistor": "Rezystor",
    "Capacitor": "Kondensator",
    "Inductor": "Cewka",
    "DC source": "Źródło DC",
    "AC source": "Źródło AC",
    "Ground": "Masa",
    "Diode": "Dioda",
    "LED": "LED",
    "NPN": "NPN",
    "PNP": "PNP",
    "N-MOSFET": "N-MOSFET",
    "Op amp": "Wzm. operacyjny",
    "Switch": "Przełącznik",
    "Potentiometer": "Potencjometr",
    "Lamp": "Żarówka",
    "Voltmeter": "Woltomierz",
    "Label": "Etykieta",
    "Rail (+V)": "Szyna (+V)",
    "Push switch": "Przycisk",
    "Ammeter": "Amperomierz",
    "Value": "Wartość",
    "Invalid value": "Niepoprawna wartość",
    "Mobile UI for CircuitJS1": "Mobilny interfejs CircuitJS1",
    "Source code": "Kod źródłowy",
    "Desktop version": "Wersja desktopowa",
    "Edit mode": "Tryb edycji",
};

const tables: Record<string, Record<string, string>> = { pl };

function detectLanguage(): string {
    try {
        const qp = new URLSearchParams(window.location.search).get("lang");
        if (qp)
            return qp.toLowerCase();
    } catch (e) { /* ignore */ }
    const l = (navigator.languages && navigator.languages.length > 0 ? navigator.languages[0] : navigator.language) || "en";
    return l.toLowerCase();
}

export const mobileLang: string = detectLanguage();
const table: Record<string, string> | null = tables[mobileLang.split("-")[0]] ?? null;

// translate a mobile shell string
export function t(s: string): string {
    if (table == null)
        return s;
    return table[s] ?? s;
}
