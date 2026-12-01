# Rubik's Cube Solver

Fresh Kociemba two-phase solver (Node 22, main.ts). Phase 1 drives twist/flip/slice
coordinates into subgroup G1; phase 2 solves inside G1. Enumerates phase-1 depths,
keeps the shortest complete solution, and also solves the inverse cube. All tables
generate at startup; budgets count nodes, never the clock, so runs are deterministic.

Practice set (10 cubes, par 14-16): solutions 16-21 moves, total score 6417.8 vs
the house baseline two-phase 1.0.0 total 5649.7 (21-22 moves), ~24 s wall.
