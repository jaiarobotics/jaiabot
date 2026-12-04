// Copyright 2026:
//   JaiaRobotics LLC
// File authors:
//   Toby Schneider <toby@gobysoft.org>
//
//
// This file is part of the JaiaBot Project Binaries
// ("The Jaia Binaries").
//
// The Jaia Binaries are free software: you can redistribute them and/or modify
// them under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 2 of the License, or
// (at your option) any later version.
//
// The Jaia Binaries are distributed in the hope that they will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License
// along with the Jaia Binaries.  If not, see <http://www.gnu.org/licenses/>.

#include "reach_checks.h"

#include <cerrno>
#include <utility>

#include <netdb.h>
#include <poll.h>
#include <sys/socket.h>
#include <unistd.h>

namespace
{
std::vector<bool> connect_all(const std::vector<std::string>& addresses, const std::string& port,
                              std::chrono::milliseconds timeout)
{
    const auto deadline = std::chrono::steady_clock::now() + timeout;
    std::vector<bool> connected(addresses.size(), false);
    std::vector<int> fds(addresses.size(), -1);

    for (std::size_t i = 0; i < addresses.size(); ++i)
    {
        addrinfo hints{};
        hints.ai_flags = AI_NUMERICHOST | AI_NUMERICSERV;
        hints.ai_socktype = SOCK_STREAM;
        addrinfo* info = nullptr;
        if (getaddrinfo(addresses[i].c_str(), port.c_str(), &hints, &info) != 0)
            continue;

        int fd = socket(info->ai_family, SOCK_STREAM | SOCK_NONBLOCK | SOCK_CLOEXEC, 0);
        if (fd >= 0)
        {
            if (connect(fd, info->ai_addr, info->ai_addrlen) == 0)
                connected[i] = true;
            else if (errno == EINPROGRESS)
                fds[i] = fd;
            if (fds[i] < 0)
                close(fd);
        }
        freeaddrinfo(info);
    }

    while (true)
    {
        std::vector<pollfd> pending;
        std::vector<std::size_t> index;
        for (std::size_t i = 0; i < fds.size(); ++i)
        {
            if (fds[i] >= 0)
            {
                pending.push_back({fds[i], POLLOUT, 0});
                index.push_back(i);
            }
        }

        const auto remaining = std::chrono::duration_cast<std::chrono::milliseconds>(
            deadline - std::chrono::steady_clock::now());
        if (pending.empty() || remaining.count() <= 0)
            break;

        if (poll(pending.data(), pending.size(), remaining.count()) < 0 && errno != EINTR)
            break;

        for (std::size_t p = 0; p < pending.size(); ++p)
        {
            if (!pending[p].revents)
                continue;
            const std::size_t i = index[p];
            int error = 0;
            socklen_t length = sizeof(error);
            connected[i] =
                getsockopt(fds[i], SOL_SOCKET, SO_ERROR, &error, &length) == 0 && error == 0;
            close(fds[i]);
            fds[i] = -1;
        }
    }

    for (int fd : fds)
        if (fd >= 0)
            close(fd);

    return connected;
}
} // namespace

jaiabot::apps::ReachChecks::ReachChecks(int port, std::chrono::milliseconds timeout)
    : port_(std::to_string(port)), timeout_(timeout), thread_([this]() { run(); })
{
}

jaiabot::apps::ReachChecks::~ReachChecks()
{
    {
        std::lock_guard<std::mutex> lock(mutex_);
        stop_ = true;
    }
    requested_.notify_one();
    thread_.join();
}

void jaiabot::apps::ReachChecks::start(int bot_id, const std::string& address)
{
    {
        std::lock_guard<std::mutex> lock(mutex_);
        requests_.push_back({bot_id, address});
    }
    requested_.notify_one();
}

std::vector<jaiabot::apps::ReachChecks::Result> jaiabot::apps::ReachChecks::take_results()
{
    std::lock_guard<std::mutex> lock(mutex_);
    return std::exchange(results_, {});
}

void jaiabot::apps::ReachChecks::run()
{
    while (true)
    {
        std::vector<Request> requests;
        {
            std::unique_lock<std::mutex> lock(mutex_);
            requested_.wait(lock, [this]() { return stop_ || !requests_.empty(); });
            if (stop_)
                return;
            requests.swap(requests_);
        }

        std::vector<std::string> addresses;
        for (const auto& request : requests) addresses.push_back(request.address);
        const auto connected = connect_all(addresses, port_, timeout_);

        std::lock_guard<std::mutex> lock(mutex_);
        for (std::size_t i = 0; i < requests.size(); ++i)
            results_.push_back({requests[i].bot_id, connected[i]});
    }
}
