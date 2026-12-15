import { Connection, PublicKey } from '@solana/web3.js';
import axios from 'axios';
import { env } from '../config/env.js';
import { KNOWN_PROGRAMS } from '../config/strategies.js';
import { SecurityCheckResult } from '../types/index.js';
import { getCached, REDIS_KEYS, setCached } from './redis.js';

const solanaConnection = new Connection(
  env.HELIUS_RPC_URL || 'https://api.mainnet-beta.solana.com',
  'confirmed'
);

interface RugCheckReport {
  mint: string;
  tokenProgram: string;
  tokenType: string;
  creator?: string;
  totalHolders?: number;
  topHolders?: Array<{
    address: string;
    pct: number;
    uiAmount: number;
    insider?: boolean;
  }>;
  risks?: Array<{
    name: string;
    level: string;
    description: string;
    score: number;
    value?: string;
  }>;
  score?: number;
  token?: {
    mintAuthority: string | null;
    freezeAuthority: string | null;
    supply: number;
    decimals: number;
  };
  markets?: Array<{
    pubkey: string;
    marketType: string;
    lp?: {
      lpLocked: number;
      lpUnlocked: number;
      lpTotal: number;
      lpLockedPct: number;
      lpBurnedPct?: number;
    };
  }>;
}

// 0ms In-Memory cache for lightning-fast repeated checks across radar cycles
const inMemorySecurityCache = new Map<string, { result: SecurityCheckResult; expiresAt: number }>();

/**
 * Runs contract safety checks via RugCheck with Pump.fun bypass & Redis caching
 * Extracts rich holder distribution, snipers, bundles, and dev wallet analytics
 */
export async function verifyTokenSecurity(
  tokenMint: string,
  programId: string
): Promise<SecurityCheckResult> {
  const isPumpFun = programId === KNOWN_PROGRAMS.PUMP_FUN;

  // 1. Check in-memory fast cache (0ms)
  const memCached = inMemorySecurityCache.get(tokenMint);
  if (memCached && memCached.expiresAt > Date.now()) {
    return memCached.result;
  }

  // 2. Check Redis cache
  const cacheKey = REDIS_KEYS.SECURITY_CACHE(tokenMint);
  const cached = await getCached<SecurityCheckResult>(cacheKey);
  if (cached) {
    inMemorySecurityCache.set(tokenMint, { result: cached, expiresAt: Date.now() + 600_000 });
    return cached;
  }

  // 3. Query RugCheck API with strict 2000ms timeout for ultra-fast throughput
  try {
    const url = `https://api.rugcheck.xyz/v1/tokens/${tokenMint}/report`;
    const response = await axios.get<RugCheckReport>(url, {
      timeout: 2000,
      headers: { 'User-Agent': 'SolanaCopyTradingBot/1.0' },
    });

    const report = response.data;
    const reasons: string[] = [];

    // Check mint authority
    const mintRevoked = report.token?.mintAuthority === null;
    if (!mintRevoked) {
      reasons.push('Mint authority is NOT revoked (infinite supply risk).');
    }

    // Check freeze authority
    const freezeRevoked = report.token?.freezeAuthority === null;
    if (!freezeRevoked) {
      reasons.push('Freeze authority is NOT revoked (honeypot/blacklist risk).');
    }

    // Check LP burned / locked
    let lpSecure = false;
    let burnedPct = 0;
    if (report.markets && report.markets.length > 0) {
      const primaryLp = report.markets[0]?.lp;
      const lockedPct = primaryLp?.lpLockedPct || 0;
      burnedPct = primaryLp?.lpBurnedPct || 0;
      lpSecure = (lockedPct + burnedPct) >= 88;
      if (!lpSecure) {
        reasons.push(`Liquidity is not sufficiently burned or locked (${(lockedPct + burnedPct).toFixed(1)}%).`);
      }
    } else {
      reasons.push(isPumpFun
        ? 'Pump.fun bonding-curve liquidity status was not verified by the available report.'
        : 'No verifiable Raydium or AMM LP pool detected on RugCheck.');
    }

    // RugCheck Risk Score check: Filter danger risks, ignoring standard early-stage 'warn' flags (e.g. high MC per holder)
    const hasRiskData = Array.isArray(report.risks);
    if (!hasRiskData) reasons.push('RugCheck risk data is unavailable.');
    const dangerRisks = (report.risks || []).filter((r) => r.level === 'danger');
    if (dangerRisks.length > 0) {
      const names = dangerRisks.map((r) => r.name).join(', ');
      reasons.push(`Critical danger risks identified by RugCheck: ${names}`);
    }

    const dangerScore = dangerRisks.reduce((acc, r) => acc + (r.score || 0), 0);
    const scoreSafe = hasRiskData && dangerScore <= 500 && dangerRisks.length === 0;
    if (!scoreSafe) {
      reasons.push(`RugCheck critical danger score is elevated (${dangerScore} > 500).`);
    }

    // Holder concentration check from RugCheck top holders
    const topHolders = report.topHolders || [];
    const hasHolderData = topHolders.length >= 10;
    if (!hasHolderData) reasons.push('At least ten holder records are required; concentration risk cannot be verified from incomplete holder data.');
    const creator = report.creator || `${tokenMint.slice(0, 4)}...${tokenMint.slice(-4)}`;
    const top10HoldPct = Number(topHolders.slice(0, 10).reduce((acc, h) => acc + (h.pct || 0), 0).toFixed(1));
    const devItem = topHolders.find((h) => h.address === creator);
    const devHoldingPct = devItem ? Number(devItem.pct.toFixed(1)) : 0.0;
    if (!devItem) reasons.push('Creator holder record is unavailable; developer concentration cannot be verified.');

    let concentrationSafe = hasHolderData && Boolean(devItem);
    if (top10HoldPct > 45.0) {
      concentrationSafe = false;
      reasons.push(`Top 10 holder supply concentration is too high (${top10HoldPct}% > 45%).`);
    }
    if (devHoldingPct > 15.0) {
      concentrationSafe = false;
      reasons.push(`Dev wallet holds excessive supply (${devHoldingPct}% > 15%).`);
    }

    const passed = mintRevoked && freezeRevoked && lpSecure && scoreSafe && dangerRisks.length === 0 && concentrationSafe;

    // Build rich holder distribution from RugCheck
    const holderDistribution = topHolders.slice(0, 20).map((h) => {
      const isDev = h.address === creator;
      const isBundle = Boolean(h.insider);
      let type: 'dev' | 'bundle' | 'whale' | 'fish' | 'shrimp' = 'shrimp';
      if (isDev) type = 'dev';
      else if (isBundle) type = 'bundle';
      else if (h.pct >= 3.0) type = 'whale';
      else if (h.pct >= 1.0) type = 'fish';

      return {
        address: h.address,
        pct: Number(h.pct.toFixed(1)),
        type,
      };
    });

    const top20HoldPct = Number(topHolders.slice(0, 20).reduce((acc, h) => acc + (h.pct || 0), 0).toFixed(1));

    const securityStatus = passed ? (top20HoldPct > 45 ? 'WARNING' : 'SAFE') : 'DANGER';
    const securityIcon = securityStatus === 'SAFE' ? '✅' : securityStatus === 'WARNING' ? '⚠️' : '🚨';

    const result: SecurityCheckResult = {
      passed,
      isPumpFun,
      mintAuthorityRevoked: mintRevoked,
      freezeAuthorityRevoked: freezeRevoked,
      lpBurnedOrLocked: lpSecure,
      score: report.score,
      reasons,
      analytics: {
        securityStatus,
        securityIcon,
        ...(report.totalHolders !== undefined ? { holderCount: report.totalHolders } : {}),
        ...(hasHolderData ? {
          bundleCount: topHolders.filter((h) => h.insider).length,
          top20HoldPct,
          topHoldersDistribution: holderDistribution,
        } : {}),
        ...(devItem ? { devAddress: creator, devHoldingPct } : {}),
        ...(report.markets?.[0]?.lp ? { lpBurntPct: Number(burnedPct.toFixed(0)) } : {}),
      },
    };

    // Cache security report in memory and Redis for 10 minutes
    inMemorySecurityCache.set(tokenMint, { result, expiresAt: Date.now() + 600_000 });
    await setCached(cacheKey, result, 600);
    return result;
  } catch (err: any) {
    console.warn(`⚠️ RugCheck API delay/error for ${tokenMint}: ${err.message}. Engaging Layer-2 Direct Solana RPC Verification...`);

    // Layer 2: Direct Solana RPC Fallback (Zero dropped gems on API lag)
    try {
      const onChainResult = await verifyOnChainMintSecurity(tokenMint, isPumpFun);
      inMemorySecurityCache.set(tokenMint, { result: onChainResult, expiresAt: Date.now() + 600_000 });
      await setCached(cacheKey, onChainResult, 600);
      return onChainResult;
    } catch (rpcErr: any) {
      console.warn(`⚠️ Direct RPC verification also failed for ${tokenMint}:`, rpcErr.message);
      return {
        passed: false,
        isPumpFun: false,
        mintAuthorityRevoked: false,
        freezeAuthorityRevoked: false,
        lpBurnedOrLocked: false,
        reasons: [`RugCheck & RPC check error: ${err.message}. Fail-closed security applied.`],
      };
    }
  }
}

/**
 * Layer 2 Fallback: Directly verifies Mint Authority and Freeze Authority on-chain via Solana RPC
 * Runs in <100ms and is immune to external API rate limits
 */
export async function verifyOnChainMintSecurity(
  tokenMint: string,
  isPumpFunHint: boolean = false
): Promise<SecurityCheckResult> {
  const isPumpFun = isPumpFunHint || tokenMint.toLowerCase().endsWith('pump');

  try {
    const pubkey = new PublicKey(tokenMint);
    const accountInfo = await solanaConnection.getParsedAccountInfo(pubkey);

    if (!accountInfo?.value) {
      throw new Error('Token mint account not found on-chain');
    }

    const data: any = accountInfo.value.data;
    const parsedInfo = data?.parsed?.info;

    if (!parsedInfo) {
      throw new Error('Unrecognized mint account structure');
    }

    const mintAuthorityRevoked = parsedInfo.mintAuthority === null;
    const freezeAuthorityRevoked = parsedInfo.freezeAuthority === null;

    // Pump.fun tokens have protocol-enforced locked curve liquidity until Raydium migration
    const lpBurnedOrLocked = false; // RPC mint checks do not verify pool liquidity or LP lock/burn status.

    const passed = false; // Mint authority checks alone are insufficient to establish token safety.
    const reasons: string[] = [];

    if (!mintAuthorityRevoked) reasons.push('Mint authority is NOT revoked on-chain.');
    if (!freezeAuthorityRevoked) reasons.push('Freeze authority is NOT revoked on-chain.');
    reasons.push('Liquidity lock/burn status was not verified by the RPC fallback; security result remains unapproved.');

    console.log(`🛡️ [Layer-2 Direct RPC Security] Mint ${tokenMint.slice(0, 6)}... Mint Revoked: ${mintAuthorityRevoked ? '✅' : '❌'} | Freeze Revoked: ${freezeAuthorityRevoked ? '✅' : '❌'} | Passed: ${passed ? '✅' : '❌'}`);

    return {
      passed,
      isPumpFun,
      mintAuthorityRevoked,
      freezeAuthorityRevoked,
      lpBurnedOrLocked,
      score: passed ? 0 : 500,
      reasons,
      analytics: {
        securityStatus: 'DANGER',
        securityIcon: '🚨',
      },
    };
  } catch (err: any) {
    throw new Error(`Direct RPC check failed: ${err.message}`);
  }
}
