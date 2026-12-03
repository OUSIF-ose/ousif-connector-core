PYTHON ?= python

.PHONY: check demo profiles audit clean

check:
	$(PYTHON) conformance.py

demo:
	$(PYTHON) examples/run_demo.py

profiles:
	$(PYTHON) cli.py profiles

audit:
	$(PYTHON) cli.py audit

clean:
	find . -type d -name __pycache__ -exec rm -rf {} +
