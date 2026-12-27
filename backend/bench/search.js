import { createUser, search } from '../src/core.js';
import { performance } from 'node:perf_hooks';
Date.now = () => Date.parse('2026-12-27T13:00:00+05:30');
const user = createUser({ diet: 'veg', city: 'Bengaluru' });
for (let i = 0; i < 30; i++) search(user);
const start = performance.now();
for (let i = 0; i < 500; i++) search(user);
console.log(`500 searches: ${(performance.now() - start).toFixed(2)} ms`);
