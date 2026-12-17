#!/usr/bin/env python3

from pyjaia.series import Series


def make_ramp():
    # y = utime / 1e6, sampled once a second
    return Series(name='ramp', utime=[0, 1e6, 2e6, 3e6], y_values=[0.0, 1.0, 2.0, 3.0])


def test_get_value_at_time_interpolates_inner_interval():
    assert make_ramp().getValueAtTime(1.5e6, interpolate=True) == 1.5


def test_get_value_at_time_interpolates_last_interval():
    """A time between the last two samples is interpolated like any other."""
    assert make_ramp().getValueAtTime(2.5e6, interpolate=True) == 2.5


def test_get_value_at_time_without_interpolation_holds_previous_value():
    assert make_ramp().getValueAtTime(2.5e6) == 2.0


def test_make_uniform_interpolates_up_to_the_last_sample():
    uniform = make_ramp().makeUniform(4.0)
    for utime, value in zip(uniform.utime, uniform.y_values):
        assert abs(value - utime / 1e6) < 1e-9, f'value {value} at utime {utime}'
