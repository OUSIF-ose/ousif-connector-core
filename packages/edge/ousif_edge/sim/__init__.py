"""Stand-ins for devices, so that a reader can be tried and tested without one.

A reader starts its stand-in when the configuration file says "simulate": true, and marks every state that it then
reports with the warning SIMULATED_SOURCE. Nothing here is used with a physical device.
"""
