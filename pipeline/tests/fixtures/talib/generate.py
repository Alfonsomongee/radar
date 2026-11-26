"""Regenerate the TA-Lib golden values (run once, outside CI):

uv run --with ta-lib python tests/fixtures/talib/generate.py
"""

import json
from pathlib import Path

import numpy as np
import talib

rng = np.random.default_rng(20261112)
n = 400
close = 100 * np.exp(np.cumsum(rng.normal(0, 0.015, n)))
close[150:160] = close[149]  # flat stretch: RSI with zero gains and losses
spread = np.abs(rng.normal(0, 0.01, n)) * close
high = np.maximum(close, np.roll(close, 1)) + spread
low = np.minimum(close, np.roll(close, 1)) - spread
high[0], low[0] = close[0] + spread[0], close[0] - spread[0]


def clean(a: np.ndarray) -> list[float | None]:
    return [None if np.isnan(x) else round(float(x), 10) for x in a]


out = {
    "talib_version": talib.__version__,
    "high": clean(high),
    "low": clean(low),
    "close": clean(close),
    "SMA50": clean(talib.SMA(close, 50)),
    "SMA200": clean(talib.SMA(close, 200)),
    "ATR14": clean(talib.ATR(high, low, close, 14)),
    "ATR22": clean(talib.ATR(high, low, close, 22)),
    "RSI14": clean(talib.RSI(close, 14)),
}
Path(__file__).with_name("golden.json").write_text(json.dumps(out), encoding="utf-8")
print("ok", talib.__version__)
