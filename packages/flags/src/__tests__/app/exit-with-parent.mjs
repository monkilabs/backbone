// `next start` runs on when the test that started it is killed. Its input ends then, however the test ended.
process.stdin.on('end', () => process.exit()).resume();
