"""Checks the REST API page generator in src/doc/markdown/page012_rest_api.py."""
import importlib.util
import os
import sys
import unittest

REPO = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', '..'))
PROTO_DIR = os.environ.get('JAIABOT_PYTHON_PROTO_DIR')

page = None
TEST_PACKAGE = 'jaiabot_test_rest_api_doc'


def load_page():
    global page
    if page is not None:
        return
    sys.path.insert(0, PROTO_DIR)
    sys.path.insert(0, os.path.join(REPO, 'src', 'python', 'pyjaia', 'src'))
    path = os.path.join(REPO, 'src', 'doc', 'markdown', 'page012_rest_api.py')
    spec = importlib.util.spec_from_file_location('page012_rest_api', path)
    page = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(page)
    add_test_messages()


def add_test_messages():
    """Adds Leaf, Middle, Outer and Undocumented to the default descriptor pool."""
    from google.protobuf import descriptor_pb2, descriptor_pool
    from jaiabot.messages import option_extensions_pb2

    FIELD = descriptor_pb2.FieldDescriptorProto
    file_proto = descriptor_pb2.FileDescriptorProto(
        name=f'{TEST_PACKAGE}.proto', package=TEST_PACKAGE, syntax='proto2')

    def add_field(message, name, number, doc=None, message_type=None,
                  repeated=False, oneof_index=None):
        field = message.field.add(
            name=name, number=number,
            label=FIELD.LABEL_REPEATED if repeated else FIELD.LABEL_OPTIONAL)
        if message_type:
            field.type = FIELD.TYPE_MESSAGE
            field.type_name = f'.{TEST_PACKAGE}.{message_type}'
        else:
            field.type = FIELD.TYPE_DOUBLE
        if oneof_index is not None:
            field.oneof_index = oneof_index
        if doc:
            field.options.Extensions[option_extensions_pb2.field].rest_api.doc = doc

    leaf = file_proto.message_type.add(name='Leaf')
    add_field(leaf, 'value', 1, doc='Leaf value.')
    add_field(leaf, 'undocumented', 2)

    middle = file_proto.message_type.add(name='Middle')
    add_field(middle, 'leaf', 1, doc='Middle leaf.', message_type='Leaf')

    outer = file_proto.message_type.add(name='Outer')
    outer.oneof_decl.add(name='choice')
    add_field(outer, 'scalar', 1, doc='Outer scalar.')
    add_field(outer, 'middle', 2, message_type='Middle')
    add_field(outer, 'leaves', 3, doc='Outer leaves.', message_type='Leaf', repeated=True)
    add_field(outer, 'choice_leaf', 4, doc='Choice leaf.', message_type='Leaf', oneof_index=0)

    undocumented = file_proto.message_type.add(name='Undocumented')
    add_field(undocumented, 'value', 1)

    descriptor_pool.Default().Add(file_proto)


def test_message(name):
    from google.protobuf import descriptor_pool
    return descriptor_pool.Default().FindMessageTypeByName(f'{TEST_PACKAGE}.{name}')


@unittest.skipUnless(PROTO_DIR, 'JAIABOT_PYTHON_PROTO_DIR is not set (run through ctest)')
class TestFieldDocs(unittest.TestCase):
    def setUp(self):
        load_page()

    def test_lists_every_documented_field_by_path(self):
        self.assertEqual(page.collect_field_docs(test_message('Outer')), [
            '* `scalar`  Outer scalar.',
            '* `middle.leaf`  Middle leaf.',
            '* `middle.leaf.value`  Leaf value.',
            '* `leaves`  Outer leaves.',
            '* `leaves.value`  Leaf value.',
            '* `choice_leaf`  Choice leaf.',
            '* `choice_leaf.value`  Leaf value.',
        ])

    def test_section_has_title_and_one_line_per_doc(self):
        section = page.generate_field_doc_section(test_message('Middle'), 'Fields [x]')
        self.assertEqual(section.title, 'Fields [x]')
        self.assertEqual(section.content,
                         '* `leaf`  Middle leaf.\n* `leaf.value`  Leaf value.\n')

    def test_no_section_without_docs(self):
        self.assertIsNone(page.generate_field_doc_section(test_message('Undocumented'), 'Fields [x]'))

    def test_status_response_lists_its_field_docs(self):
        section = page.generate_response_section('status')
        fields = [s for s in section.subsections if s.title == 'Fields [status (response)]']
        self.assertEqual(len(fields), 1)
        self.assertIn('* `time`  ', fields[0].content)


@unittest.skipUnless(PROTO_DIR, 'JAIABOT_PYTHON_PROTO_DIR is not set (run through ctest)')
class TestSampleJson(unittest.TestCase):
    def setUp(self):
        load_page()

    def test_mission_plan_sample_has_speeds_safety_and_segment_settings(self):
        from jaiabot.messages.mission_pb2 import MissionPlan
        plan = MissionPlan()
        page.introspect_and_populate(plan, '', {})

        self.assertTrue(plan.speeds.HasField('transit'))
        self.assertTrue(plan.speeds.HasField('stationkeep_outer'))
        self.assertTrue(plan.bottom_depth_safety_params.HasField('safety_depth'))
        self.assertGreater(len(plan.segments), 0)
        segment = plan.segments[0]
        self.assertTrue(segment.HasField('start_goal_index'))
        self.assertTrue(segment.HasField('speed'))
        self.assertTrue(segment.bottom_depth_safety_params.HasField('safety_depth'))
        self.assertGreater(len(segment.lane_start_goal_indices), 0)


if __name__ == '__main__':
    unittest.main()
