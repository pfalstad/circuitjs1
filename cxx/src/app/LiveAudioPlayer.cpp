/*
    Copyright (C) Paul Falstad and Iain Sharp

    This file is part of CircuitJS1.

    CircuitJS1 is free software: you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 2 of the License, or
    (at your option) any later version.

    CircuitJS1 is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU General Public License for more details.

    You should have received a copy of the GNU General Public License
    along with CircuitJS1.  If not, see <http://www.gnu.org/licenses/>.
*/

#include "LiveAudioPlayer.h"

#include <algorithm>
#include <atomic>
#include <chrono>
#include <mutex>
#include <thread>

#include "LiveAudioStream.h"
#include "core/CircuitElm.h"
#include "miniaudio.h"

struct LiveAudioPlayer::Impl {
    ma_device device;
    bool deviceOpen = false;
    LiveAudioStream stream;  // used only by the audio thread, once it's running
    double volumeNow;        // (also)
    double volumeStep;       // how much of the way to volume it goes each sample
    std::mutex mutex;        // for pending
    std::vector<float> pending;  // samples on their way to stream
    std::atomic<float> volume;
    std::atomic<bool> stopping{false}, ended{false};

    Impl(int rate, double volume)
        : stream(rate, rate), volumeNow(volume), volumeStep(1 - std::exp(-1 / (.02 * rate))), volume((float) volume) {
        pending.reserve(rate);
    }
};

// called on miniaudio's audio thread
static void dataCallback(ma_device *device, void *output, const void *, ma_uint32 frameCount) {
    LiveAudioPlayer::Impl *impl = static_cast<LiveAudioPlayer::Impl *>(device->pUserData);
    float *out = static_cast<float *>(output);
    {
        // (if push() has it locked, we'll get them next time)
        std::unique_lock<std::mutex> lock(impl->mutex, std::try_to_lock);
        if (lock.owns_lock()) {
            impl->stream.add(impl->pending.data(), impl->pending.size());
            impl->pending.clear();
        }
    }
    if (impl->stopping)
        impl->stream.finish();
    if (!impl->stream.process(out, frameCount))
        impl->ended = true;
    // change the volume gradually, to avoid clicks
    double target = impl->volume;
    for (ma_uint32 i = 0; i != frameCount; i++) {
        impl->volumeNow += (target - impl->volumeNow) * impl->volumeStep;
        out[i] = (float) (out[i] * impl->volumeNow);
    }
}

LiveAudioPlayer::LiveAudioPlayer(int rate, double volume)
    : impl(std::make_unique<Impl>(rate, volume)), rate(rate), chunk((size_t) std::ceil(rate / 100.)) {}

bool LiveAudioPlayer::start() {
    ma_device_config config = ma_device_config_init(ma_device_type_playback);
    config.playback.format = ma_format_f32;
    config.playback.channels = 1;
    config.sampleRate = (ma_uint32) rate;
    config.dataCallback = dataCallback;
    config.pUserData = impl.get();
    if (ma_device_init(nullptr, &config, &impl->device) != MA_SUCCESS)
        return false;
    impl->deviceOpen = true;
    return ma_device_start(&impl->device) == MA_SUCCESS;
}

LiveAudioPlayer::~LiveAudioPlayer() {
    if (!impl->deviceOpen)
        return;
    // give it a moment to fade out (but don't wait long, in case the device has gone away)
    impl->stopping = true;
    for (int i = 0; i != 20 && !impl->ended && ma_device_is_started(&impl->device); i++)
        std::this_thread::sleep_for(std::chrono::milliseconds(5));
    ma_device_uninit(&impl->device);
}

void LiveAudioPlayer::setVolume(double volume) {
    impl->volume = (float) volume;
}

void LiveAudioPlayer::push(double v) {
    // take out DC, with a 20 Hz high-pass filter
    if (std::isnan(lastIn))
        lastIn = v;
    double x = lastOut = (lastOut + v - lastIn) * (1 - 2 * CircuitElm::pi * 20 / rate);
    lastIn = v;
    // scale to the recent peak level (falling over 5 seconds), but don't blow up tiny signals
    peak = std::max(std::abs(x), peak * (1 - 1 / (5. * rate)));
    chunk[chunkLen++] = (float) (.25 * x / std::max(peak, .01));
    if (chunkLen == chunk.size()) {
        std::lock_guard<std::mutex> lock(impl->mutex);
        // (if the device has stopped taking them, don't let them pile up)
        if (impl->pending.size() < (size_t) rate)
            impl->pending.insert(impl->pending.end(), chunk.begin(), chunk.end());
        chunkLen = 0;
    }
}
