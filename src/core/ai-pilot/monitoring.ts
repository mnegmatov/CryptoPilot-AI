import type { AiPilotAccount, DriftMetrics, ModelArtifact } from "./types";

export function computeDriftMetrics(
  account: AiPilotAccount,
  artifact: ModelArtifact | null,
  featureSnapshots: number[][]
): DriftMetrics {
  const regimeDistribution: Record<string, number> = {};
  for (const tel of Object.values(account.telemetries)) {
    regimeDistribution[tel.regime] = (regimeDistribution[tel.regime] || 0) + 1;
  }

  const driftedFeatures: string[] = [];
  let maxZ = 0;

  if (artifact?.driftBaseline && featureSnapshots.length > 0) {
    const { means, stds } = artifact.driftBaseline;
    const nFeat = artifact.featureNames.length;
    for (let f = 0; f < nFeat; f++) {
      const vals = featureSnapshots.map((v) => v[f]).filter((x) => Number.isFinite(x));
      if (!vals.length) continue;
      const avg = vals.reduce((s, x) => s + x, 0) / vals.length;
      const std = stds[f] > 1e-9 ? stds[f] : 1;
      const z = Math.abs((avg - means[f]) / std);
      if (z > maxZ) maxZ = z;
      if (z >= 2.5) driftedFeatures.push(artifact.featureNames[f]);
    }
  }

  const closed = account.tradeHistory.slice(0, 30);
  const recentWinRatePct = closed.length >= 5
    ? Number(((closed.filter((t) => t.netPnl > 0).length / closed.length) * 100).toFixed(1))
    : null;
  const takenDecisions = account.decisions.filter((d) => d.action === "TAKEN" && d.winProbability !== null).slice(0, 30);
  const predictedAvgProbPct = takenDecisions.length >= 5
    ? Number(((takenDecisions.reduce((s, d) => s + (d.winProbability ?? 0), 0) / takenDecisions.length) * 100).toFixed(1))
    : null;
  const calibrationGapPct = recentWinRatePct !== null && predictedAvgProbPct !== null
    ? Number(Math.abs(recentWinRatePct - predictedAvgProbPct).toFixed(1))
    : null;

  return {
    checkedAt: Date.now(),
    maxZScore: Number(maxZ.toFixed(2)),
    featureDriftStatus: maxZ >= 3.5 || driftedFeatures.length >= 4 ? "DRIFT" : maxZ >= 2.0 || driftedFeatures.length >= 2 ? "WATCH" : "OK",
    driftedFeatures: driftedFeatures.slice(0, 5),
    regimeDistribution,
    recentWinRatePct,
    predictedAvgProbPct,
    calibrationGapPct,
  };
}
