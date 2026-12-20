/** 真实子进程崩溃注入：state 已保存、receipt 尚未写出时 process.exit(1)。 */
import { processPendingTickets } from './life-pending-sim.mjs';

const dir = process.argv[2];
const crashId = process.argv[3] || '';
if (!dir) {
  console.error('usage: life-pending-sim-crash.mjs <dataDir> [ticketId]');
  process.exit(2);
}
const res = processPendingTickets(dir, {
  crashAfterSaveForId: crashId || 'first',
  onCrash: () => process.exit(1),
});
// 若没有命中 crash id 则写到 stderr 方便断言
console.error(`no crash triggered: ${JSON.stringify(res)}`);
process.exit(3);
