"""Stands in for python3-netifaces, so the generated configuration does not
depend on the network interfaces of the machine running the tests."""

AF_INET = 2
AF_INET6 = 10


def interfaces():
    return ['lo']


def ifaddresses(interface):
    return {AF_INET: [{'addr': '127.0.0.1'}], AF_INET6: [{'addr': '::1'}]}
