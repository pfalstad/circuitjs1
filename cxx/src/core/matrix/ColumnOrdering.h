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

#include <vector>

// Find an order to eliminate the columns of an n*n matrix in, to keep the LU factors sparse.
// Uses the minimum degree algorithm: treat the matrix as a graph, and repeatedly remove the
// node with the fewest neighbors, connecting those neighbors to each other (that's the
// fill-in that eliminating it causes).  entries are the nonzero entries, as col*n+row.
// Returns q, where q[k] is the column to eliminate at step k.
std::vector<int> minimumDegreeOrder(int n, const std::vector<int> &entries);
