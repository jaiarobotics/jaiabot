#define BOOST_TEST_MODULE jaiabot_test_comms_buffer_config_bounds
#include <boost/test/included/unit_test.hpp>

#include <filesystem>
#include <fstream>
#include <regex>
#include <string>

#include <dccl/codec.h>
#include <goby/middleware/protobuf/intervehicle.pb.h>
#include <google/protobuf/util/message_differencer.h>

using goby::middleware::intervehicle::protobuf::Subscription;

namespace
{
Subscription make_subscription()
{
    Subscription subscription;
    subscription.set_api_version(1);
    subscription.mutable_header()->set_src(1);
    subscription.mutable_header()->add_dest(2);
    subscription.set_action(Subscription::SUBSCRIBE);
    subscription.set_dccl_id(1);
    subscription.set_group(1);
    return subscription;
}

void set_setting(goby::acomms::protobuf::DynamicBufferConfig& buffer, const std::string& name,
                 double value)
{
    const auto* field = buffer.GetDescriptor()->FindFieldByName(name);
    const auto* reflection = buffer.GetReflection();
    if (field->cpp_type() == google::protobuf::FieldDescriptor::CPPTYPE_DOUBLE)
        reflection->SetDouble(&buffer, field, value);
    else
        reflection->SetUInt32(&buffer, field, static_cast<std::uint32_t>(value));
}
} // namespace

// A subscriber's buffer settings reach the publishing node inside Goby's DCCL Subscription,
// which drops any value outside its field bounds without an error
BOOST_AUTO_TEST_CASE(every_buffer_setting_in_the_config_templates_survives_a_subscription)
{
    dccl::Codec codec;
    codec.load<Subscription>();

    const std::regex setting(
        R"(^\s*(value_base|ttl|max_queue|blackout_time)\s*:\s*(-?[0-9]*\.?[0-9]+))");
    int checked = 0;
    for (const auto& entry :
         std::filesystem::recursive_directory_iterator(JAIABOT_CONFIG_TEMPLATES_DIR))
    {
        if (!entry.is_regular_file())
            continue;

        std::ifstream file(entry.path());
        std::string line;
        for (int line_number = 1; std::getline(file, line); ++line_number)
        {
            std::smatch match;
            if (!std::regex_search(line, match, setting))
                continue;

            auto subscription = make_subscription();
            auto& buffer = *subscription.mutable_intervehicle()->mutable_buffer();
            set_setting(buffer, match[1], std::stod(match[2]));

            std::string bytes;
            codec.encode(&bytes, subscription);
            Subscription decoded;
            codec.decode(bytes, &decoded);

            BOOST_TEST(google::protobuf::util::MessageDifferencer::Equals(
                           decoded.intervehicle().buffer(), buffer),
                       entry.path().string()
                           << ":" << line_number << ": " << match[1] << ": " << match[2]
                           << " doesn't survive Goby's DCCL Subscription");
            ++checked;
        }
    }
    BOOST_TEST(checked > 0);
}

BOOST_AUTO_TEST_CASE(a_fractional_value_base_is_dropped)
{
    dccl::Codec codec;
    codec.load<Subscription>();

    auto subscription = make_subscription();
    subscription.mutable_intervehicle()->mutable_buffer()->set_value_base(0.05);

    std::string bytes;
    codec.encode(&bytes, subscription);
    Subscription decoded;
    codec.decode(bytes, &decoded);

    BOOST_TEST(!decoded.intervehicle().buffer().has_value_base());
}
