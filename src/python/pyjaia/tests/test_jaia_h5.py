#!/usr/bin/env python3

from pathlib import Path

import h5py
import numpy as np
import pytest

from pyjaia.jaialog_store.jaia_h5 import JaiaH5FileSet


TEST_H5 = Path(__file__).parent / 'test.h5'
NODE_STATUS = 'goby::middleware::frontseat::node_status/goby.middleware.frontseat.protobuf.NodeStatus'
DCCL_SCHEME = 2


@pytest.fixture
def log_dir(tmp_path):
    path = tmp_path / 'bot_offload'
    path.mkdir()
    return path


@pytest.fixture
def log_with_track(log_dir):
    path = log_dir / 'bot15_fleet0_20261124T190000.h5'
    path.symlink_to(TEST_H5)
    return path


@pytest.fixture
def log_without_node_status(log_dir):
    path = log_dir / 'bot3_fleet0_20261124T201210.h5'
    with h5py.File(path, 'w') as f:
        f['goby::health::report/goby.middleware.protobuf.VehicleHealth/_utime_'] = np.array([1, 2], dtype=np.uint64)
    return path


@pytest.fixture
def log_with_empty_track(log_dir):
    path = log_dir / 'bot4_fleet0_20261124T201500.h5'
    with h5py.File(path, 'w') as f:
        f[f'{NODE_STATUS}/_utime_'] = np.array([1], dtype=np.uint64)
        f[f'{NODE_STATUS}/_scheme_'] = np.array([DCCL_SCHEME], dtype=np.int32)
        for field in ('global_fix/lat', 'global_fix/lon', 'pose/heading', 'pose/course_over_ground'):
            f[f'{NODE_STATUS}/{field}'] = np.array([0.0])
    return path


def test_map_reads_node_status_track(log_with_track):
    track = JaiaH5FileSet([log_with_track]).map()

    assert len(track['15']) > 0


def test_map_skips_logs_without_node_status(log_with_track, log_without_node_status, log_with_empty_track):
    with_track_only = JaiaH5FileSet([log_with_track]).map()

    track = JaiaH5FileSet([log_without_node_status, log_with_track, log_with_empty_track]).map()

    assert track.keys() == with_track_only.keys()
    assert [point[0] for point in track['15']] == [point[0] for point in with_track_only['15']]
