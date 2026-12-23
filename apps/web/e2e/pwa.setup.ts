// The pwa-build project: the two builds pwa.spec.ts serves (pwaBuild.ts), made only when a
// pwa-* project runs (#39).
import { test as setup } from '@playwright/test';
import buildPwaFixtures from './pwaBuild';

setup('build v1 and v2 of the app for pwa.spec.ts', () => {
  setup.setTimeout(300_000);
  buildPwaFixtures();
});
