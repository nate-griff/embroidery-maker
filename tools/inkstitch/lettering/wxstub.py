"""Stub wx for Ink/Stitch's lettering code, then import ../trace/inkstitch_env (sys.path).

lib.lettering imports lib.update, which imports GUI modules that subclass wx classes, so the
simple module stub in inkstitch_env fails there (TypeError: __mro_entries__). Here every
attribute of a stub module is a class made by a metaclass, so it can be subclassed, called and
combined with | (L§6.1). Import this module before anything from `lib`.

Local use only (the lettering oracles); never imported by CI or `npm test`.
"""
import os
import sys
import types


class _Meta(type):
    def __getattr__(cls, name):
        if name.startswith('__'):
            raise AttributeError(name)
        return _make(name)

    def __or__(cls, other):
        return cls

    __ror__ = __or__


def _make(name):
    return _Meta(name, (_Base,), {})


class _Base(metaclass=_Meta):
    def __init__(self, *args, **kwargs):
        pass

    def __getattr__(self, name):
        if name.startswith('__'):
            raise AttributeError(name)
        return _make(name)()

    def __call__(self, *args, **kwargs):
        return _make('call')()

    def __bool__(self):
        return False

    def __or__(self, other):
        return self

    __ror__ = __or__

    def __iter__(self):
        return iter(())


class _Module(types.ModuleType):
    def __getattr__(self, name):
        if name.startswith('__'):
            raise AttributeError(name)
        return _make(name)


for _name in ['wx', 'wx.adv', 'wx.lib', 'wx.lib.newevent', 'wx.lib.scrolledpanel', 'wx.lib.agw',
              'wx.lib.agw.floatspin', 'wx.lib.mixins', 'wx.lib.mixins.listctrl', 'wx.lib.intctrl',
              'wx.html', 'wx.grid', 'wx.stc', 'wx.dataview', 'wx.propgrid']:
    sys.modules[_name] = _Module(_name)
sys.modules['wx.lib.newevent'].NewEvent = lambda: (_make('Event'), _make('EVT_EVENT'))

_TRACE = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'trace')
if _TRACE not in sys.path:
    sys.path.insert(0, _TRACE)

import inkstitch_env  # noqa: E402,F401  (sys.path; its own wx stub defers to the one above)
