import os, sys, functools
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
here = os.path.dirname(os.path.abspath(__file__))
if sys.stderr is None:
    sys.stderr = open(os.path.join(here, "server.log"), "a", buffering=1)
class H(SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass
ThreadingHTTPServer(("127.0.0.1", 8080), functools.partial(H, directory=here)).serve_forever()
