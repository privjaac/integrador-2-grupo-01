#!/usr/bin/env python3
"""Measure an API-node failure in the local synthetic lab only."""
import datetime as dt
import json
import subprocess
import sys
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import ProxyHandler, build_opener

LAB = Path(__file__).resolve().with_name("lab.sh")
URL = "http://127.0.0.1:18080/readyz"
NODES = {"api-1", "api-2"}
OPENER = build_opener(ProxyHandler({}))  # Do not route localhost probes through an environment proxy.


def compose(*args, **kwargs):
    return subprocess.run(["sh", str(LAB), *args], check=True, text=True, **kwargs)


def probe():
    start = time.monotonic()
    try:
        with OPENER.open(URL, timeout=1) as resp:
            return resp.status, resp.headers.get("X-Elisa-Lab-Node"), time.monotonic() - start
    except HTTPError as exc:
        return exc.code, None, time.monotonic() - start
    except (URLError, TimeoutError):
        return 0, None, time.monotonic() - start


def main():
    for service in sorted(NODES):
        ident = compose("ps", "-q", service, capture_output=True).stdout.strip()
        if not ident or "\n" in ident:
            raise SystemExit(f"No existe una sola instancia activa para {service} del laboratorio.")
        expected = compose("exec", "-T", service, "printenv", "DB_NAME", capture_output=True).stdout.strip()
        if expected != "elisa_continuity_lab":
            raise SystemExit("El servicio no está configurado para la base sintética.")
    baseline = [probe() for _ in range(12)]
    if any(status != 200 or node not in NODES for status, node, latency in baseline) or {row[1] for row in baseline} != NODES:
        raise SystemExit("No se observó tráfico exitoso por ambas réplicas; no se detuvo ningún nodo.")

    utc = dt.datetime.now(dt.timezone.utc).isoformat()
    t0 = time.monotonic()
    measurements = []
    # Nonblocking stop maintains continuous probes during the observed transition.
    child = subprocess.Popen(["sh", str(LAB), "stop", "--timeout", "0", "api-1"], stdout=sys.stderr)
    try:
        streak = 0
        transition = None
        stop_elapsed = None
        while time.monotonic() - t0 < 13:
            status, node, latency = probe()
            elapsed = time.monotonic() - t0
            measurements.append({"after_stop_request_s": round(elapsed, 3), "status": status, "node": node, "latency_s": round(latency, 3)})
            if child.poll() is not None:
                if child.returncode != 0:
                    raise SystemExit("No se pudo detener el nodo de laboratorio.")
                if stop_elapsed is None:
                    stop_elapsed = elapsed
                streak = streak + 1 if status == 200 and node == "api-2" else 0
                if streak >= 3 and transition is None:
                    transition = elapsed
                if transition is not None and elapsed >= transition + 4:
                    break
            time.sleep(0.2)
    finally:
        try:
            child.wait(timeout=20)
        finally:
            compose("start", "api-1", stdout=sys.stderr)
    result = {
        "scope": "synthetic-lab / API node only",
        "started_utc": utc,
        "baseline_node_counts": {node: sum(r[1] == node for r in baseline) for node in NODES},
        "stop_confirmed_s": round(stop_elapsed, 3) if stop_elapsed is not None else None,
        "three_successive_responses_on_api_2_s": round(transition, 3) if transition is not None else None,
        "failed_requests": sum(r["status"] != 200 for r in measurements),
        "samples": measurements,
    }
    print(json.dumps(result, indent=2))
    return 0 if transition is not None and measurements[-1]["node"] == "api-2" else 1


if __name__ == "__main__":
    raise SystemExit(main())
