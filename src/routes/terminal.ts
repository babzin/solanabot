import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { timingSafeEqual } from 'crypto';
import { env } from '../config/env.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { prisma } from '../services/db.js';
import { terminalEvents, TerminalEventType } from '../services/events.js';
import { getTokensForDate, getActiveTrackedTokens, getTrackedToken } from '../services/earlyTokenStore.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
function loadTerminalHtml(): string {
  const possiblePaths = [
    path.resolve(__dirname, '../views/terminal.html'),
    path.resolve(process.cwd(), 'src/views/terminal.html'),
    path.resolve(process.cwd(), 'dist/views/terminal.html'),
  ];
  for (const p of possiblePaths) {
    if (fs.existsSync(p)) {
      try {
        return fs.readFileSync(p, 'utf8');
      } catch {}
    }
  }
  return '<!DOCTYPE html><html><head><title>Soul Terminal</title></head><body><h1>Soul Terminal Online</h1></body></html>';
}

export async function terminalRoutes(fastify: FastifyInstance): Promise<void> {
  const htmlTemplate = loadTerminalHtml();

  /**
   * Main Soul Terminal Dashboard
   */
  fastify.get('/', async (_request: FastifyRequest, reply: FastifyReply) => {
    reply.type('text/html').send(htmlTemplate);
  });

  /**
   * Token View (/token/:mint) - rich UI with deep-linked initial mint
   */
  fastify.get('/token/:mint', async (request: FastifyRequest<{ Params: { mint: string } }>, reply: FastifyReply) => {
    const { mint } = request.params;
    const injectedHtml = htmlTemplate.replace(
      '</head>',
      `<script>window.__INITIAL_TOKEN_MINT__ = ${JSON.stringify(mint)};</script></head>`
    );
    reply.type('text/html').send(injectedHtml);
  });

  /**
   * Active Early Trending Tokens API
   */
  fastify.get('/api/trending', async (request: FastifyRequest<{ Querystring: { date?: string } }>, reply: FastifyReply) => {
    try {
      const today = new Date().toISOString().slice(0, 10);
      const targetDate = request.query?.date || today;

      let tokens: any[] = [];
      try {
        tokens = await prisma.earlyTrendingToken.findMany({
          where: { alertDate: targetDate },
          orderBy: { createdAt: 'desc' },
        });
      } catch {}

      if (!tokens || tokens.length === 0) {
        tokens = await getTokensForDate(targetDate);
      }

      // If queried today and it's a fresh day with 0 tokens, fallback to active tokens
      if ((!tokens || tokens.length === 0) && !request.query?.date) {
        tokens = await getActiveTrackedTokens();
      }

      // Format BigInt fields safely for JSON serialization
      let totalMultiplier = 0;
      const serialized = tokens.map((t) => {
        const mult = t.peakPriceUsd && t.entryPriceUsd > 0
          ? t.peakPriceUsd / t.entryPriceUsd
          : (1 + (t.lastMilestonePct || 0) / 100);
        totalMultiplier += mult;
        return {
          ...t,
          pairCreatedAt: t.pairCreatedAt ? Number(t.pairCreatedAt) : null,
        };
      });

      return reply.send({
        date: targetDate,
        count: serialized.length,
        totalMultiplier: Math.round(totalMultiplier),
        tokens: serialized,
      });
    } catch (err: any) {
      return reply.code(500).send({ error: 'Failed to retrieve trending tokens', details: err.message });
    }
  });

  /**
   * Token Details & Forensics API
   */
  fastify.get('/api/token/:mint', async (request: FastifyRequest<{ Params: { mint: string } }>, reply: FastifyReply) => {
    const { mint } = request.params;
    try {
      let token: any = null;
      try {
        token = await prisma.earlyTrendingToken.findUnique({
          where: { tokenMint: mint },
        });
      } catch {}

      if (!token) {
        token = await getTrackedToken(mint);
      }

      if (!token) {
        return reply.code(404).send({ error: 'Token not found' });
      }

      return reply.send({
        ...token,
        pairCreatedAt: token.pairCreatedAt ? Number(token.pairCreatedAt) : null,
      });
    } catch (err: any) {
      return reply.code(500).send({ error: 'Failed to retrieve token details', details: err.message });
    }
  });

  /**
   * Daily Flopped Coins API (the coins that dumped or had heavy retracements strictly today)
   */
  fastify.get('/api/flops', async (request: FastifyRequest<{ Querystring: { date?: string } }>, reply: FastifyReply) => {
    try {
      const today = new Date().toISOString().slice(0, 10);
      const targetDate = request.query?.date || today;

      let tokens: any[] = [];
      try {
        tokens = await prisma.earlyTrendingToken.findMany({
          where: { alertDate: targetDate },
          orderBy: { createdAt: 'desc' },
        });
      } catch {}

      if (!tokens || tokens.length === 0) {
        tokens = await getTokensForDate(targetDate);
      }

      if (!tokens || tokens.length === 0) {
        const allActive = await getActiveTrackedTokens();
        if (allActive.length > 0) {
          const dates = [...new Set(allActive.map((t) => t.alertDate).filter(Boolean))].sort().reverse();
          if (dates.length > 0) {
            tokens = allActive.filter((t) => t.alertDate === dates[0]);
          }
        }
      }

      const flopped = tokens
        .map((t) => {
          const dropFromEntryPct = t.entryPriceUsd > 0
            ? ((t.lastAlertedPriceUsd - t.entryPriceUsd) / t.entryPriceUsd) * 100
            : 0;
          const dropFromPeakPct = t.peakPriceUsd > 0
            ? ((t.lastAlertedPriceUsd - t.peakPriceUsd) / t.peakPriceUsd) * 100
            : dropFromEntryPct;
          const currentMc = t.entryPriceUsd > 0
            ? (t.lastAlertedPriceUsd / t.entryPriceUsd) * t.entryMarketCap
            : t.entryMarketCap;

          return {
            ...t,
            pairCreatedAt: t.pairCreatedAt ? Number(t.pairCreatedAt) : null,
            dropFromEntryPct: Number(dropFromEntryPct.toFixed(1)),
            dropFromPeakPct: Number(dropFromPeakPct.toFixed(1)),
            currentMarketCap: Math.round(currentMc),
            isFlop: dropFromEntryPct <= -20 || (dropFromPeakPct <= -45 && dropFromEntryPct <= 10) || (t.lastDipMilestonePct === -50 && dropFromEntryPct <= -30),
          };
        })
        .filter((t) => t.isFlop)
        .sort((a, b) => a.dropFromEntryPct - b.dropFromEntryPct);

      let totalFlopDropPct = 0;
      flopped.forEach((f) => {
        totalFlopDropPct += Math.abs(f.dropFromEntryPct);
      });
      const totalDrawdownMultiplier = Number((totalFlopDropPct / 100).toFixed(1));
      const totalDrawdownPercent = Math.round(totalFlopDropPct);

      return reply.send({
        date: targetDate,
        count: flopped.length,
        totalDrawdownMultiplier,
        totalDrawdownPercent,
        tokens: flopped,
      });
    } catch (err: any) {
      return reply.code(500).send({ error: 'Failed to retrieve flopped tokens', details: err.message });
    }
  });

  /**
   * 24hr Stats & Top Gainers Hall of Fame API
   */
  fastify.get('/api/stats/24h', async (_request: FastifyRequest, reply: FastifyReply) => {
    try {
      const today = new Date().toISOString().slice(0, 10);
      let tokens: any[] = [];
      try {
        tokens = await prisma.earlyTrendingToken.findMany({
          where: { alertDate: today },
          orderBy: { createdAt: 'desc' },
        });
      } catch {}

      if (!tokens || tokens.length === 0) {
        tokens = await getTokensForDate(today);
      }

      if (!tokens || tokens.length === 0) {
        const allActive = await getActiveTrackedTokens();
        if (allActive.length > 0) {
          const dates = [...new Set(allActive.map((t) => t.alertDate).filter(Boolean))].sort().reverse();
          if (dates.length > 0) {
            tokens = allActive.filter((t) => t.alertDate === dates[0]);
          }
        }
      }

      const totalSignals = tokens.length;
      let winsCount = 0;
      let totalWinMultiplier = 0;
      let bestToken: any = null;
      let bestMult = 1.0;

      const counts = {
        x2: 0,
        x5: 0,
        x10: 0,
        x15plus: 0,
      };

      for (const t of tokens) {
        const mult = t.peakPriceUsd && t.entryPriceUsd > 0
          ? t.peakPriceUsd / t.entryPriceUsd
          : 1.0;

        if (mult >= 1.5) {
          winsCount++;
          totalWinMultiplier += mult;
        }

        if (mult >= 2.0) counts.x2++;
        if (mult >= 5.0) counts.x5++;
        if (mult >= 10.0) counts.x10++;
        if (mult >= 15.0) counts.x15plus++;

        if (mult > bestMult) {
          bestMult = mult;
          bestToken = {
            symbol: t.tokenSymbol,
            name: t.tokenName,
            mint: t.tokenMint,
            multiplier: Number(mult.toFixed(1)),
            entryMarketCap: t.entryMarketCap,
            peakMarketCap: t.peakPriceUsd ? (t.peakPriceUsd / t.entryPriceUsd) * t.entryMarketCap : t.entryMarketCap,
          };
        }
      }

      const winRate = totalSignals > 0 ? Math.round((winsCount / totalSignals) * 100) : null;
      const avgProfit = winsCount > 0 ? Number((totalWinMultiplier / winsCount).toFixed(1)) : null;

      return reply.send({
        date: today,
        totalSignals,
        winRatePercent: winRate,
        avgWinMultiplier: avgProfit,
        bestToken,
        breakdown: counts,
      });
    } catch (err: any) {
      return reply.code(500).send({ error: 'Failed to calculate stats', details: err.message });
    }
  });

  /**
   * Weekly Cumulative Performance & PnL API
   */
  fastify.get('/api/stats/weekly', async (request: FastifyRequest<{ Querystring: { offset?: string; tradeSol?: string } }>, reply: FastifyReply) => {
    try {
      const offset = parseInt(request.query?.offset || '0', 10) || 0;
      const tradeSol = parseFloat(request.query?.tradeSol || '0.1') || 0.1;
      const { calculateWeeklyStats } = await import('../services/weeklyReport.js');
      const stats = await calculateWeeklyStats(offset, tradeSol);
      if (!stats || stats.totalSignals === 0) {
        return reply.send({ message: 'No report found', totalSignals: 0, stats: null });
      }
      return reply.send(stats);
    } catch (err: any) {
      return reply.code(404).send({ error: 'No report found', details: err.message });
    }
  });

  /**
   * Server-Sent Events (SSE) Live Feed for Terminal
   */
  fastify.get('/api/events', async (request: FastifyRequest, reply: FastifyReply) => {
    reply.raw.setHeader('Content-Type', 'text/event-stream');
    reply.raw.setHeader('Cache-Control', 'no-cache');
    reply.raw.setHeader('Connection', 'keep-alive');
    reply.raw.flushHeaders();

    // Send initial keep-alive comment
    reply.raw.write(': connected\n\n');

    const onNewTrending = (candidate: any) => {
      reply.raw.write(`event: ${TerminalEventType.NEW_TRENDING}\ndata: ${JSON.stringify(candidate)}\n\n`);
    };

    const onPricePump = (pumpData: any) => {
      reply.raw.write(`event: ${TerminalEventType.PRICE_PUMP}\ndata: ${JSON.stringify(pumpData)}\n\n`);
    };

    const onPriceDip = (dipData: any) => {
      reply.raw.write(`event: ${TerminalEventType.PRICE_DIP}\ndata: ${JSON.stringify(dipData)}\n\n`);
    };

    terminalEvents.on(TerminalEventType.NEW_TRENDING, onNewTrending);
    terminalEvents.on(TerminalEventType.PRICE_PUMP, onPricePump);
    terminalEvents.on(TerminalEventType.PRICE_DIP, onPriceDip);

    request.raw.on('close', () => {
      terminalEvents.off(TerminalEventType.NEW_TRENDING, onNewTrending);
      terminalEvents.off(TerminalEventType.PRICE_PUMP, onPricePump);
      terminalEvents.off(TerminalEventType.PRICE_DIP, onPriceDip);
    });
  });

  /**
   * Live execution is intentionally disabled in this monitoring-only build.
   */
  fastify.post('/api/trade/snipe', async (_request: FastifyRequest, reply: FastifyReply) => {
    return reply.code(410).send({ success: false, enabled: false, error: 'Live trading is disabled. This service is for read-only monitoring and paper simulation.' });
  });

  fastify.get('/api/positions', async (_request: FastifyRequest, reply: FastifyReply) => {
    return reply.send({ enabled: false, message: 'Live positions are unavailable because live trading is disabled.', active: [], all: [] });
  });

  /**
   * Adaptive Loss-Learning Feedback Engine Telemetry API
   */
  fastify.get('/api/learner', async (_request: FastifyRequest, reply: FastifyReply) => {
    try {
      const { getLearnedFlopMemory, getLearnedLossDashboard } = await import('../services/lossLearner.js');
      return reply.send({
        success: true,
        memory: getLearnedFlopMemory(),
        dashboardHtml: getLearnedLossDashboard(),
      });
    } catch (err: any) {
      return reply.code(500).send({ success: false, error: err.message });
    }
  });

  /**
   * Paper Trading Portfolio & Telemetry API ($1,000 Real-Market Fidelity)
   */
  fastify.get('/api/paper/portfolio', async (_request: FastifyRequest, reply: FastifyReply) => {
    try {
      const { getPaperPortfolioSummary } = await import('../services/paperTrading.js');
      const summary = await getPaperPortfolioSummary();
      return reply.send(summary);
    } catch (err: any) {
      return reply.code(500).send({ success: false, error: err.message });
    }
  });

  /**
   * Admin-only paper wallet controls.
   * This project currently maintains one shared simulator wallet, not per-user wallets.
   */
  const authorizePaperWalletAdmin = (request: FastifyRequest, reply: FastifyReply): boolean => {
    const suppliedKey = request.headers['x-admin-key'];
    const expectedKey = env.ADMIN_SECRET_KEY;
    if (!expectedKey) {
      reply.code(503).send({ success: false, error: 'Paper wallet controls unavailable: configure ADMIN_SECRET_KEY (32+ characters).' });
      return false;
    }
    if (typeof suppliedKey !== 'string') {
      reply.code(401).send({ success: false, error: 'Admin authorization required.' });
      return false;
    }
    const supplied = Buffer.from(suppliedKey, 'utf8');
    const expected = Buffer.from(expectedKey, 'utf8');
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      reply.code(401).send({ success: false, error: 'Invalid admin authorization.' });
      return false;
    }
    return true;
  };

  /**
   * Reset shared paper wallet to $1,000 and clear open positions + paper history.
   */
  fastify.post('/api/paper/reset', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!authorizePaperWalletAdmin(request, reply)) return;
    try {
      const { resetPaperTradingWallet } = await import('../services/paperTrading.js');
      const wallet = await resetPaperTradingWallet();
      return reply.send({ success: true, message: 'Paper wallet reset to $1,000.00. Open positions and paper history were cleared.', wallet });
    } catch (err: any) {
      request.log.error({ err }, 'Paper wallet reset failed');
      return reply.code(500).send({ success: false, error: 'Paper wallet reset failed.' });
    }
  });

  /**
   * Admin-only paper wallet top-up. Accepts a positive USD amount up to $100,000.
   */
  fastify.post('/api/paper/fund', async (request: FastifyRequest<{ Body: { amountUsd?: number } }>, reply: FastifyReply) => {
    if (!authorizePaperWalletAdmin(request, reply)) return;
    const amountUsd = request.body?.amountUsd;
    if (typeof amountUsd !== 'number' || !Number.isFinite(amountUsd) || amountUsd <= 0 || amountUsd > 100000) {
      return reply.code(400).send({ success: false, error: 'amountUsd must be a number greater than $0 and no more than $100,000.' });
    }
    const roundedAmount = Math.round(amountUsd * 100) / 100;
    if (roundedAmount <= 0) {
      return reply.code(400).send({ success: false, error: 'Top-up amount must be at least $0.01.' });
    }
    try {
      const { topUpPaperTradingWallet } = await import('../services/paperTrading.js');
      const wallet = await topUpPaperTradingWallet(roundedAmount);
      return reply.send({ success: true, message: `Paper wallet topped up by ${roundedAmount.toFixed(2)}.`, wallet });
    } catch (err: any) {
      request.log.error({ err }, 'Paper wallet top-up failed');
      return reply.code(500).send({ success: false, error: 'Paper wallet top-up failed.' });
    }
  });

  /**
   * Live exits are disabled; paper exits remain available separately.
   */
  fastify.post('/api/trade/exit-all', async (_request: FastifyRequest, reply: FastifyReply) => {
    return reply.code(410).send({ success: false, enabled: false, error: 'Live trading and live position exits are disabled.' });
  });

  fastify.post('/api/trade/exit/:mint', async (_request: FastifyRequest, reply: FastifyReply) => {
    return reply.code(410).send({ success: false, enabled: false, error: 'Live trading and live position exits are disabled.' });
  });

  /**
   * Paper exits are blocked until authenticated user-level access control exists.
   */
  fastify.post('/api/paper/exit-all', async (_request: FastifyRequest, reply: FastifyReply) => {
    return reply.code(403).send({ success: false, error: 'Paper portfolio write endpoints are disabled until authenticated user-level access control is implemented.' });
  });

  /**
   * Exit Specific Paper Position API
   */
  fastify.post('/api/paper/exit/:mint', async (request: FastifyRequest<{ Params: { mint: string } }>, reply: FastifyReply) => {
    return reply.code(403).send({ success: false, error: 'Paper portfolio write endpoints are disabled until authenticated user-level access control is implemented.' });
  });

}


