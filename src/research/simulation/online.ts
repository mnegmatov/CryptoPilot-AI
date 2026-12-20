// Online logistic classifier. The label is the next six bars' direction after
// 20 bp friction. A label becomes available only when that sixth bar closes.
export function onlineTrend(close: number[], fast: number[], slow: number[], atr: number[]) {
  const w = [0, 0, 0, 0];
  const features = (i: number) => [1, (fast[i]-slow[i])/atr[i],
    (close[i]-close[i-6])/atr[i], (close[i]-fast[i])/atr[i]]
    .map(x => Number.isFinite(x) ? Math.tanh(x) : 0);
  const predict = (x: number[]) => 1/(1+Math.exp(-x.reduce((s,v,j)=>s+v*w[j],0)));
  return close.map((price,i) => {
    if(i < 56) return 0.5;
    const x = features(i-6);
    const error = Number(price > close[i-6]*1.002) - predict(x);
    for(let j=0;j<w.length;j++) w[j]+=0.02*error*x[j];
    return predict(features(i));
  });
}
