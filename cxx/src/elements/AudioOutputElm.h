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

#pragma once

#include <memory>

#include "../core/CircuitElm.h"
#include "../core/LiveAudio.h"
#include "../core/PanelButton.h"

class AudioOutputElm : public CircuitElm {
public:
    bool showPropertiesOnCreate() override { return false; }
    ELM_CLASS(AudioOutputElm)
    // play live, as the simulation runs, if it's fast enough.  Otherwise, play what was recorded
    static constexpr int FLAG_LIVE = 1;
    static constexpr double LIVE_CHECK_TIME = 3;  // seconds
    int dataCount = 0;
    int dataPtr = 0;
    std::vector<double> data;
    bool dataFull = false;
    std::unique_ptr<PanelButton> button;
    int samplingRate = 0;
    int labelNum = 0;
    double duration = 0;
    double volume = .5;  // slider position, 0 to 1
    std::unique_ptr<LiveAudio> live;  // while playing live
    bool canGoLive = false;           // in live mode, and running fast enough
    double slowSince = 0;             // when it stopped running fast enough, or 0
    // for noticing that the simulation is too slow for live audio: when to check (0 to start
    // timing), the simulated seconds since it started, and when the last sample was
    double liveCheckAt = 0;
    double liveTime = 0;
    double liveLast = 0;
    // whose recording was played last
    static AudioOutputElm *playing;
    double sampleStep = 0;
    double dataStart = 0;
    static int lastSamplingRate;
    static bool okToChangeTimeStep;

    // the sample being recorded: voltage * time so far, and the time it covers
    double partialSum = 0;
    double partialTime = 0;

    // the last played audio, as a WAV file (TS: document.audioBlob)
    static std::vector<unsigned char> lastWav;

    AudioOutputElm(int xx, int yy);
    AudioOutputElm(int xa, int ya, int xb, int yb, int f, StringTokenizer &st);
    ~AudioOutputElm() override;

    void dumpXml(XmlElement *doc, XmlElement *elem) override;
    void undumpXml(CircuitXMLDeserializer &xml) override;
    void draggingDone() override { setTimeStep(); }
    // get next unused labelNum value
    int getNextLabelNum();
    int getDumpType() override { return 211; }
    std::string getXmlDumpType() override { return "aout"; }
    bool isAudioOutputElm() override { return true; }
    int getPostCount() override { return 1; }
    void reset() override;
    void setPoints() override;
    void draw(Graphics &g) override;
    double getVoltageDiff() override { return nodes[0]->v; }
    void getInfo(std::vector<std::string> &arr) override;
    // Records the input being at v for the next dt seconds.  Each sample is the exact average
    // over its period, so how long the time step is, and whether the sampling rate is a multiple
    // of it, don't matter.
    void addLevel(double v, double dt);
    void stepFinished() override;
    void setDataCount();
    std::optional<EditInfo> getEditInfo(int n) override;
    void setEditValue(int n, EditInfo &ei) override;
    // time steps per sample.  Accuracy depends on the time step, not on how many there are per sample,
    // so higher sampling rates need fewer.  (moog-envelope's spectrum is off by about 4% with 64000
    // steps per second, and 10% with half that)
    int getStepsPerSample() const;
    void setTimeStep();
    void createButton();
    void setButtonLabel();
    void deleteElm() override;
    // build a WAV file from PCM int16 samples
    static std::vector<unsigned char> makeWav(const std::vector<short> &samples, int sampleRate);
    static void playAudio(const std::vector<double> &samples, int sampleRate, double volume);
    // loudness is roughly logarithmic, so squaring makes the slider feel more even
    double getGain() const { return volume * volume; }
    void play();

    bool isLiveMode() const { return (flags & FLAG_LIVE) != 0; }
    // Whether it's playing live now.  While it is, the simulation runs no faster than real time (see
    // SimulationManager::getStepRate()).
    bool isLive() const { return live != nullptr; }
    // Called every frame with the speed the speed bar is asking for, and the actual speed (or 0 if
    // stopped), in simulated seconds per second.
    void updateLive(double speedWanted, double speed);
    void startLive();
    void stopLive();

private:
    void playLive(double sample);
    // the CPU can't keep up, so go back to playing what was recorded
    void liveTooSlow();
};
