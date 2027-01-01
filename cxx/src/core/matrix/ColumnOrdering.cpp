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

#include "ColumnOrdering.h"

#include <algorithm>
#include <unordered_set>

namespace {

// a set that keeps its elements in the order they were added, like a JS Set.  (the order
// breaks ties between nodes of the same degree, so it has to match to get the same results)
struct OrderedIntSet {
    std::vector<int> items;
    std::unordered_set<int> lookup;

    void add(int x) {
        if (lookup.insert(x).second)
            items.push_back(x);
    }
    void remove(int x) {
        if (lookup.erase(x))
            items.erase(std::find(items.begin(), items.end(), x));
    }
    int size() const { return (int) items.size(); }
    void clear() {
        items.clear();
        lookup.clear();
    }
};

}  // namespace

std::vector<int> minimumDegreeOrder(int n, const std::vector<int> &entries) {
    std::vector<OrderedIntSet> adj(n);
    for (int e : entries) {
        int row = e % n, col = e / n;
        if (row != col) {
            adj[row].add(col);
            adj[col].add(row);
        }
    }

    // nodes by degree.  a node is added again whenever its degree changes, so skip
    // any that have been eliminated or have a different degree now
    std::vector<std::vector<int>> buckets(n);
    for (int i = n - 1; i >= 0; i--)
        buckets[adj[i].size()].push_back(i);

    std::vector<int> q(n);
    std::vector<bool> done(n, false);
    int degree = 0;
    for (int k = 0; k < n;) {
        if (buckets[degree].empty()) {
            degree++;
            continue;
        }
        int node = buckets[degree].back();
        buckets[degree].pop_back();
        if (done[node] || adj[node].size() != degree)
            continue;
        done[node] = true;
        q[k++] = node;
        const std::vector<int> neighbors = adj[node].items;
        for (int a : neighbors) {
            OrderedIntSet &s = adj[a];
            s.remove(node);
            for (int b : neighbors)
                if (a != b)
                    s.add(b);
        }
        for (int a : neighbors) {
            int d = adj[a].size();
            buckets[d].push_back(a);
            if (d < degree)
                degree = d;
        }
        adj[node].clear();
    }
    return q;
}
