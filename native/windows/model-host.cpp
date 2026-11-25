#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <filesystem>
#include <string>
#include <vector>

int main() {
    std::vector<wchar_t> name(32768);
    const auto length = GetModuleFileNameW(nullptr, name.data(), static_cast<DWORD>(name.size()));
    if (!length || length >= name.size()) return 1;
    const auto directory = std::filesystem::path(std::wstring(name.data(), length)).parent_path();
    const auto node = directory / L"node.exe";
    const auto script = directory / L"model-host.cjs";
    std::wstring command = L"\"" + node.native() + L"\" \"" + script.native() + L"\"";
    STARTUPINFOW startup{};
    startup.cb = sizeof(startup);
    startup.dwFlags = STARTF_USESTDHANDLES;
    startup.hStdInput = GetStdHandle(STD_INPUT_HANDLE);
    startup.hStdOutput = GetStdHandle(STD_OUTPUT_HANDLE);
    startup.hStdError = GetStdHandle(STD_ERROR_HANDLE);
    for (HANDLE stream : {startup.hStdInput, startup.hStdOutput, startup.hStdError}) {
        if (!stream || stream == INVALID_HANDLE_VALUE ||
            !SetHandleInformation(stream, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT)) return 1;
    }
    PROCESS_INFORMATION child{};
    if (!CreateProcessW(node.c_str(),command.data(),nullptr,nullptr,TRUE,CREATE_NO_WINDOW,
                        nullptr,directory.c_str(),&startup,&child)) return 1;
    CloseHandle(child.hThread);
    WaitForSingleObject(child.hProcess, INFINITE);
    DWORD status = 1;
    GetExitCodeProcess(child.hProcess,&status);
    CloseHandle(child.hProcess);
    return static_cast<int>(status);
}
