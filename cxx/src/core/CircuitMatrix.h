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

#include <memory>
#include <stdexcept>
#include <vector>

#include "matrix/SparseLU.h"

class CircuitElm;
class CircuitNode;
class VoltageSource;

// thrown when an element stamps a linear matrix in doStep()
class FrozenMatrixError : public std::runtime_error {
public:
    FrozenMatrixError() : std::runtime_error("linear matrix changed in doStep()") {}
};

// one independent sub-matrix of the circuit (one per closure of matrix-connected nodes)
class CircuitMatrix {
public:
    std::vector<std::vector<double>> matrix;
    std::vector<double> rightSide;
    std::vector<double> origRightSide;
    std::vector<std::vector<double>> origMatrix;
    std::vector<int> permute;
    int size = 0;
    int nodeCount = 0;   // number of node rows (vs rows come after)
    bool nonLinear = false;
    std::vector<double> nodeVoltages;
    std::vector<double> lastNodeVoltages;
    std::unique_ptr<SparseLU> sparseLU;
    // which solver this matrix uses; chosen the first time it's factored after clear()
    bool useSparse = false;
    bool solverChosen = false;
    // set once a linear matrix has been factored.  It's not factored again, so changes to it
    // would be ignored
    bool frozen = false;
    std::vector<CircuitNode *> nodeList;
    // the elements connected to those nodes that have a calculateCurrent(), each listed once
    std::vector<CircuitElm *> currentElms;
    std::vector<VoltageSource *> voltageSourceList;

    // the entries stamped since clear(), as col*size+row; every other entry of
    // matrix and origMatrix is zero, so the sparse solver resets and converts only these
    // instead of all size*size entries
    std::vector<int> stamped;
    bool stampedSorted = true;

    void clear();
    // save the matrix and right side as stamped by stamp(), to restore for each iteration
    void saveOriginal();
    // convert matrix for the sparse solver.  This returns the same object each time, with new values,
    // until more entries are stamped.  All the stamped entries are included, even if they're zero
    // now, so the structure stays the same and SparseLU can reuse it
    const std::shared_ptr<DMatrixSparseCSC> &toSparse();
    // set matrix back to origMatrix, to start a new iteration
    void restore();
    // get the order for the sparse solver to eliminate columns in.  Any order gives the right answer,
    // so keep using the same one, even after clear() (which is called whenever the time step
    // changes), unless enough entries have been added since that there may be a much better one
    const std::shared_ptr<const std::vector<int>> &getColumnOrder();

    void stamp(int row, int col, double x) {
        if (frozen)
            throw FrozenMatrixError();
        matrix[row][col] += x;
        size_t k = (size_t) col * size + row;
        unsigned char flag = stampedFlags[k];
        if (flag < stampFlag) {
            stampedFlags[k] = stampFlag;
            haveStepEntries = false;
            if (flag == 0) {
                stamped.push_back((int) k);
                stampedSorted = false;
                haveEntryRows = false;
            }
        }
    }

private:
    static constexpr unsigned char NOT_IN_STEP = 1;
    static constexpr unsigned char IN_STEP = 2;

    // for each entry: 0 if not stamped, NOT_IN_STEP, or IN_STEP if stamped since saveOriginal()
    std::vector<unsigned char> stampedFlags;
    unsigned char stampFlag = NOT_IN_STEP;

    // for the sparse solver: the row of each entry in stamped (when sorted), where each column starts
    // in it, and the matrix we convert it to.  Kept until more entries are stamped
    bool haveEntryRows = false;  // (TS: entryRows isn't null)
    std::vector<int> entryRows;
    std::vector<int> columnStarts;
    std::shared_ptr<DMatrixSparseCSC> sparse;

    // for the sparse solver: the entries stamped by doStep(), as indexes in stamped (when sorted).  The
    // rest always have the same values as in origMatrix, and in sparse once we've converted them, so
    // we don't need to copy them each time.  Kept until doStep() stamps an entry it hasn't before
    bool haveStepEntries = false;  // (TS: stepEntries isn't null)
    std::vector<int> stepEntries;
    std::vector<int> stepCols;

    // order for the sparse solver to eliminate columns in, and how many entries were stamped
    // when we found it
    std::shared_ptr<const std::vector<int>> columnOrder;
    size_t columnOrderEntries = 0;

    // list the entries stamped by doStep()
    void indexStepEntries();
    void indexEntries();
};
