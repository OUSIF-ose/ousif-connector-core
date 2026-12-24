from types import SimpleNamespace

ReliabilityPolicy = SimpleNamespace(BEST_EFFORT="BEST_EFFORT", RELIABLE="RELIABLE")
DurabilityPolicy = SimpleNamespace(VOLATILE="VOLATILE", TRANSIENT_LOCAL="TRANSIENT_LOCAL")


def QoSProfile(**settings):
    return SimpleNamespace(**settings)
