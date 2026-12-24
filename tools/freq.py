"""Familiarity check. Usage: python3 tools/freq.py "lava lamp" piano ...   (Zipf scale: 7=the, 5=common, 3=uncommon, <2=obscure)"""
import sys
from wordfreq import zipf_frequency as z
for a in sorted(sys.argv[1:], key=lambda a:-z(a,'en')): print(f"{z(a,'en'):.2f}  {a}")
