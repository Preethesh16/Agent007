// Agent007 dedicated endpoint enforcement. Input is a private pipe from the signed-policy supervisor.
#define WIN32_LEAN_AND_MEAN
#ifndef _WIN32_WINNT
#define _WIN32_WINNT 0x0A00
#endif
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <fwpmu.h>
#include <rpc.h>
#include <algorithm>
#include <chrono>
#include <iostream>
#include <stdexcept>
#include <sstream>
#include <string>
#include <vector>

#pragma comment(lib, "fwpuclnt.lib")
#pragma comment(lib, "ws2_32.lib")
#pragma comment(lib, "rpcrt4.lib")

namespace {
const GUID sublayer = {0x14bf61ed,0x0e76,0x4a08,{0xab,0x57,0x75,0x48,0x91,0x7b,0x29,0x07}};
wchar_t displayName[] = L"Agent007 verified dedicated endpoints";
constexpr size_t maxEndpoints = 100;
struct Endpoint { std::string address; long long deadline; };
long long now() {
    return std::chrono::duration_cast<std::chrono::milliseconds>(
        std::chrono::system_clock::now().time_since_epoch()).count();
}
void checked(DWORD code) {
    if (code != ERROR_SUCCESS) throw std::runtime_error("WFP error " + std::to_string(code));
}
class Engine {
    HANDLE handle = nullptr;
    std::vector<UINT64> filters;
public:
    Engine() {
        FWPM_SESSION0 session{};
        session.flags = FWPM_SESSION_FLAG_DYNAMIC;
        session.displayData.name = displayName;
        checked(FwpmEngineOpen0(nullptr, RPC_C_AUTHN_WINNT, nullptr, &session, &handle));
        FWPM_SUBLAYER0 layer{};
        layer.subLayerKey = sublayer;
        layer.displayData.name = displayName;
        layer.weight = 0x110;
        try { checked(FwpmSubLayerAdd0(handle, &layer, nullptr)); }
        catch (...) { FwpmEngineClose0(handle); throw; }
    }
    ~Engine() { if (handle) FwpmEngineClose0(handle); }
    Engine(const Engine&) = delete;
    Engine& operator=(const Engine&) = delete;
    void replace(const std::vector<Endpoint>& entries) {
        std::vector<UINT64> replacement;
        checked(FwpmTransactionBegin0(handle,0));
        try {
            for (auto id : filters) checked(FwpmFilterDeleteById0(handle,id));
            for (const auto& item : entries) {
                if (item.deadline <= now()) continue;
                IN_ADDR ipv4{};
                FWP_BYTE_ARRAY16 ipv6{};
                FWPM_FILTER_CONDITION0 condition{};
                condition.fieldKey = FWPM_CONDITION_IP_REMOTE_ADDRESS;
                condition.matchType = FWP_MATCH_EQUAL;
                FWPM_FILTER0 filter{};
                if (InetPtonA(AF_INET,item.address.c_str(),&ipv4)==1) {
                    filter.layerKey = FWPM_LAYER_ALE_AUTH_CONNECT_V4;
                    condition.conditionValue.type = FWP_UINT32;
                    condition.conditionValue.uint32 = ntohl(ipv4.s_addr);
                } else if (InetPtonA(AF_INET6,item.address.c_str(),ipv6.byteArray16)==1) {
                    filter.layerKey = FWPM_LAYER_ALE_AUTH_CONNECT_V6;
                    condition.conditionValue.type = FWP_BYTE_ARRAY16_TYPE;
                    condition.conditionValue.byteArray16 = &ipv6;
                } else throw std::runtime_error("Invalid dedicated address.");
                filter.subLayerKey = sublayer;
                filter.displayData.name = displayName;
                filter.weight.type = FWP_EMPTY;
                filter.action.type = FWP_ACTION_BLOCK;
                filter.numFilterConditions = 1;
                filter.filterCondition = &condition;
                UINT64 id = 0;
                checked(FwpmFilterAdd0(handle,&filter,nullptr,&id));
                replacement.push_back(id);
            }
            checked(FwpmTransactionCommit0(handle));
            filters = std::move(replacement);
        } catch (...) { FwpmTransactionAbort0(handle); throw; }
    }
};
}

int main() {
    try {
        HANDLE input = GetStdHandle(STD_INPUT_HANDLE);
        if (GetFileType(input) != FILE_TYPE_PIPE) throw std::runtime_error("Start Agent007 using its signed-policy supervisor.");
        Engine engine;
        std::cout << "Agent007 WFP session ready\n" << std::flush;
        std::vector<Endpoint> active, pending;
        std::string buffer;
        bool inFrame = false;
        for (;;) {
            auto end = std::remove_if(active.begin(),active.end(),[](const Endpoint& item){ return item.deadline <= now(); });
            if (end != active.end()) { active.erase(end,active.end()); engine.replace(active); }
            DWORD available = 0;
            if (!PeekNamedPipe(input,nullptr,0,nullptr,&available,nullptr)) break;
            if (!available) { Sleep(100); continue; }
            char data[4096];
            DWORD count = 0;
            if (!ReadFile(input,data,(std::min)(available,static_cast<DWORD>(sizeof data)),&count,nullptr) || !count) break;
            buffer.append(data,count);
            size_t newline;
            while ((newline = buffer.find('\n')) != std::string::npos) {
                const auto line = buffer.substr(0,newline);
                buffer.erase(0,newline+1);
                if (line == "begin" && !inFrame) { pending.clear(); inFrame = true; continue; }
                if (!inFrame || line.size() > 80) throw std::runtime_error("Malformed endpoint transaction.");
                if (line == "commit") {
                    engine.replace(pending);
                    active = std::move(pending);
                    inFrame = false;
                    std::cout << "Agent007 WFP transaction active\n" << std::flush;
                    continue;
                }
                Endpoint item{};
                std::string extra;
                std::istringstream fields(line);
                if (!(fields >> item.address >> item.deadline) || fields >> extra
                    || item.address.size() > 45 || item.deadline > now()+45000
                    || pending.size() >= maxEndpoints) throw std::runtime_error("Malformed endpoint rule.");
                pending.push_back(item);
            }
            if (buffer.size() > 80) throw std::runtime_error("Endpoint transaction line exceeds limit.");
        }
        return 0;
    } catch (const std::exception& error) {
        std::cerr << error.what() << '\n';
        return 1;
    }
}
