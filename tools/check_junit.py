"""Reject empty, failing or skipped qualification suites."""
import argparse
import xml.etree.ElementTree as ET
p = argparse.ArgumentParser(description=__doc__)
p.add_argument('report')
a = p.parse_args()
root = ET.parse(a.report).getroot()
cases = list(root.iter('testcase'))
if not cases:
    raise SystemExit('JUnit contains zero tests.')
problems = [c for c in cases if any(c.find(k) is not None for k in ('skipped', 'failure', 'error'))]
for suite in root.iter('testsuite'):
    for name in ('failures', 'errors', 'skipped', 'warnings'):
        if int(suite.get(name, '0')):
            raise SystemExit(f'JUnit suite has {name}: {suite.get(name)}')
if problems:
    raise SystemExit('JUnit has failing or skipped mandatory tests.')
print(f'{len(cases)} JUnit tests; zero failed, errored or skipped.')
