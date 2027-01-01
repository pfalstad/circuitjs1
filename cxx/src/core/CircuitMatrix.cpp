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

#include "CircuitMatrix.h"

#include <algorithm>

#include "matrix/ColumnOrdering.h"

void CircuitMatrix::clear() {
    matrix.assign(size, std::vector<double>(size, 0.0));
    origMatrix.assign(size, std::vector<double>(size, 0.0));
    stampedFlags.assign((size_t) size * size, 0);
    stamped.clear();
    stampedSorted = true;
    haveEntryRows = haveStepEntries = false;
    stampFlag = NOT_IN_STEP;
    useSparse = solverChosen = frozen = false;
}

void CircuitMatrix::saveOriginal() {
    origRightSide = rightSide;
    origMatrix = matrix;
    stampFlag = IN_STEP;
}

void CircuitMatrix::indexStepEntries() {
    stepEntries.clear();
    stepCols.clear();
    for (size_t k = 0; k != stamped.size(); k++)
        if (stampedFlags[stamped[k]] == IN_STEP) {
            stepEntries.push_back((int) k);
            stepCols.push_back(stamped[k] / size);
        }
    haveStepEntries = true;
}

void CircuitMatrix::indexEntries() {
    int n = size;
    if (!stampedSorted) {
        std::sort(stamped.begin(), stamped.end());
        stampedSorted = true;
    }
    int count = (int) stamped.size();
    entryRows.resize(count);
    columnStarts.assign(n + 1, 0);
    for (int k = 0; k != count; k++) {
        entryRows[k] = stamped[k] % n;
        columnStarts[stamped[k] / n + 1]++;
    }
    for (int col = 0; col != n; col++)
        columnStarts[col + 1] += columnStarts[col];
    // (always a new object, since SparseLU takes the same one to mean the same structure)
    sparse = std::make_shared<DMatrixSparseCSC>(n, n, count);
    sparse->nz_length = count;
    std::copy(entryRows.begin(), entryRows.end(), sparse->nz_rows.begin());
    std::copy(columnStarts.begin(), columnStarts.end(), sparse->col_idx.begin());
    haveEntryRows = true;
}

const std::shared_ptr<DMatrixSparseCSC> &CircuitMatrix::toSparse() {
    if (!haveEntryRows)
        indexEntries();
    std::vector<double> &values = sparse->nz_values;
    if (haveStepEntries) {
        for (size_t i = 0; i != stepEntries.size(); i++) {
            int k = stepEntries[i];
            values[k] = matrix[entryRows[k]][stepCols[i]];
        }
        return sparse;
    }
    for (int col = 0; col != size; col++)
        for (int k = columnStarts[col]; k != columnStarts[col + 1]; k++)
            values[k] = matrix[entryRows[k]][col];
    if (stampFlag == IN_STEP)
        indexStepEntries();
    return sparse;
}

void CircuitMatrix::restore() {
    if (!useSparse) {
        for (int i = 0; i != size; i++)
            std::copy(origMatrix[i].begin(), origMatrix[i].end(), matrix[i].begin());
        return;
    }
    // the sparse lu_factor leaves matrix alone, so only stamped entries can differ
    if (haveEntryRows && haveStepEntries) {
        for (size_t i = 0; i != stepEntries.size(); i++) {
            int row = entryRows[stepEntries[i]], col = stepCols[i];
            matrix[row][col] = origMatrix[row][col];
        }
        return;
    }
    for (int e : stamped) {
        int row = e % size, col = e / size;
        matrix[row][col] = origMatrix[row][col];
    }
}

const std::shared_ptr<const std::vector<int>> &CircuitMatrix::getColumnOrder() {
    if (!columnOrder || (int) columnOrder->size() != size || stamped.size() > columnOrderEntries * 1.1) {
        columnOrder = std::make_shared<const std::vector<int>>(minimumDegreeOrder(size, stamped));
        columnOrderEntries = stamped.size();
    }
    return columnOrder;
}
